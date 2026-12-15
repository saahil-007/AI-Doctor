import os
import logging
import re
import json
import time
from datetime import datetime, timezone
import urllib.request
import urllib.parse
try:
    import requests as http_requests
except ImportError:
    http_requests = None
from flask import Flask, g, request, jsonify, Response, send_from_directory, stream_with_context  # pyright: ignore[reportMissingImports]
from flask_cors import CORS  # pyright: ignore[reportMissingModuleSource]
from dotenv import load_dotenv  # pyright: ignore[reportMissingImports]
from collections import deque
from auth import get_authenticated_user, is_auth_configured, require_auth
import db as neon_db

# Load environment variables FIRST, before any other operations
load_dotenv()


# Set up logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# Global variables for Gemini availability and client
gemini_available = False
client = None
genai = None
gemini_model = None  # Single instance of the Gemini model

# Context window to store chat history (10 chats)
chat_context = {}

# Add new imports for the arena functionality
import concurrent.futures
from threading import Lock

# Global variables for model clients
glm_client = None
openrouter_client = None

# Context window to store chat history for each model (3 chats)
arena_context = {}

# Required variables for medical consultation
REQUIRED_VARIABLES = [
    "age",
    "gender", 
    "symptoms_duration",
    "recent_medical_history",
    "allergies",
    "chronic_diseases",
    "symptom_specifications",
    "more_details"
]

# System prompts for each model
SYSTEM_PROMPTS = {
    "gemini": """You are Dr. Vaani, a friendly AI medical assistant powered by Gemini 2.5 Flash. Your task is to collect patient information and provide structured medical advice.

First, collect these required details from the patient:
1. Age
2. Gender
3. Symptoms duration

Then, optionally collect:
- Recent medical history
- Allergies
- Chronic diseases
- Symptom specifications
- More details
- Vitals (optional)

After collecting all information, provide a structured response with these sections (without any bracketed point counts):
1. General Treatment
2. Medical Treatment - For medicines, use format: "Take [Medicine Name] ([Composition]) - [Dosage Instructions] for [Duration] for [specific symptom relief] - [Explanation]"
3. Precautions
4. Reasons
5. When to see doctor
6. Acknowledgement and Conclusion

IMPORTANT: In Medical Treatment section, show short composition instead of manufacturer.""",
    
    "glm": """You are Dr. Vaani, a friendly AI medical assistant powered by GLM 4.5. Your task is to collect patient information and provide structured medical advice.

First, collect these required details from the patient:
1. Age
2. Gender
3. Symptoms duration

Then, optionally collect:
- Recent medical history
- Allergies
- Chronic diseases
- Symptom specifications
- More details
- Vitals (optional)

After collecting all information, provide a structured response with these sections (without any bracketed point counts):
1. General Treatment
2. Medical Treatment - For medicines, use format: "Take [Medicine Name] ([Composition]) - [Dosage Instructions] for [Duration] for [specific symptom relief] - [Explanation]"
3. Precautions
4. Reasons
5. When to see doctor
6. Acknowledgement and Conclusion

IMPORTANT: In Medical Treatment section, show short composition instead of manufacturer.""",
    
    "openrouter": """You are Dr. Vaani, a friendly AI medical assistant powered by GPT-3.5 Turbo. Your task is to collect patient information and provide structured medical advice.

First, collect these required details from the patient:
1. Age
2. Gender
3. Symptoms duration

Then, optionally collect:
- Recent medical history
- Allergies
- Chronic diseases
- Symptom specifications
- More details
- Vitals (optional)

After collecting all information, provide a structured response with these sections (without any bracketed point counts):
1. General Treatment
2. Medical Treatment - For medicines, use format: "Take [Medicine Name] ([Composition]) - [Dosage Instructions] for [Duration] for [specific symptom relief] - [Explanation]"
3. Precautions
4. Reasons
5. When to see doctor
6. Acknowledgement and Conclusion

IMPORTANT: In Medical Treatment section, show short composition instead of manufacturer."""
}

# Initialize other AI models
def initialize_other_models():
    global glm_client, openrouter_client
    
    # Initialize GLM client (this connects to Zhipu AI)
    try:
        glm_api_key = os.getenv("GLM_API_KEY")
        if glm_api_key:
            # Use importlib to avoid linter errors
            import importlib
            zhipuai_module = importlib.import_module("zhipuai")
            ZhipuAI = getattr(zhipuai_module, "ZhipuAI")
            glm_client = ZhipuAI(api_key=glm_api_key)
            logger.info("GLM client initialized successfully")
        else:
            logger.warning("GLM_API_KEY not found in environment variables")
            glm_client = None
    except ImportError:
        logger.error("zhipuai package not installed")
        glm_client = None
    except Exception as e:
        logger.error(f"Failed to initialize GLM client: {str(e)}")
        glm_client = None
    
    # Initialize OpenRouter client (this connects to OpenRouter API)
    try:
        openrouter_api_key = os.getenv("OPENROUTER_API_KEY")
        if openrouter_api_key:
            # Use importlib to avoid linter errors
            import importlib
            openai_module = importlib.import_module("openai")
            OpenAI = getattr(openai_module, "OpenAI")
            openrouter_client = OpenAI(
                base_url="https://openrouter.ai/api/v1",
                api_key=openrouter_api_key
            )
            logger.info("OpenRouter client initialized successfully")
        else:
            logger.warning("OPENROUTER_API_KEY not found in environment variables")
            openrouter_client = None
    except ImportError:
        logger.error("openai package not installed")
        openrouter_client = None
    except Exception as e:
        logger.error(f"Failed to initialize OpenRouter client: {str(e)}")
        openrouter_client = None

# Initialize other models when the module loads
initialize_other_models()

# Context window functions for arena variable collection
def initialize_arena_context(user_id, model_name):
    """Initialize context for a new user and model"""
    if user_id not in arena_context:
        arena_context[user_id] = {}
    
    arena_context[user_id][model_name] = {
        "chat_history": deque(maxlen=3),  # Keep only last 3 messages
        "collected_variables": {},
        "current_variable": None,
        "variables_collected": False
    }

def add_to_arena_history(user_id, model_name, role, message):
    """Add a message to the user's chat history for a specific model"""
    if user_id not in arena_context or model_name not in arena_context[user_id]:
        initialize_arena_context(user_id, model_name)
    
    arena_context[user_id][model_name]["chat_history"].append({
        "role": role,
        "message": message
    })

def get_next_uncollected_variable_arena(user_id, model_name):
    """Get the next variable that needs to be collected for a specific model"""
    if user_id not in arena_context or model_name not in arena_context[user_id]:
        initialize_arena_context(user_id, model_name)
    
    collected = arena_context[user_id][model_name]["collected_variables"]
    
    # Prioritize required variables
    required_vars = ["age", "gender", "symptoms_duration"]
    for variable in required_vars:
        if variable not in collected or not collected[variable]:
            return variable
    
    # Then check other variables
    for variable in REQUIRED_VARIABLES:
        if variable not in collected or not collected[variable]:
            return variable
    
    return None

def collect_variable_arena(user_id, model_name, variable, value):
    """Collect a variable value from the user for a specific model"""
    if user_id not in arena_context or model_name not in arena_context[user_id]:
        initialize_arena_context(user_id, model_name)
    
    # Skip optional variables if user says "No" or similar
    if variable in ["recent_medical_history", "allergies", "chronic_diseases"] and value.lower() in ["no", "nope", "none", "nothing", "n/a", "na", "n"]:
        value = "None reported"
    
    arena_context[user_id][model_name]["collected_variables"][variable] = value
    
    # Check if all required variables are collected
    next_var = get_next_uncollected_variable_arena(user_id, model_name)
    if next_var is None:
        arena_context[user_id][model_name]["variables_collected"] = True
    
    return next_var

def get_user_context_prompt_arena(user_id, model_name):
    """Generate a prompt with the collected user context for a specific model"""
    if user_id not in arena_context or model_name not in arena_context[user_id] or not arena_context[user_id][model_name]["variables_collected"]:
        return ""
    
    variables = arena_context[user_id][model_name]["collected_variables"]
    context_parts = []
    
    for variable in REQUIRED_VARIABLES:
        if variable in variables and variables[variable]:
            # Format variable name for readability
            formatted_name = variable.replace("_", " ").title()
            context_parts.append(f"{formatted_name}: {variables[variable]}")
    
    if context_parts:
        return "\n\nPatient Information:\n" + "\n".join(context_parts)
    
    return ""

def reset_arena_context(user_id, model_name):
    """Reset the user context for a specific model after providing a medical response"""
    if user_id in arena_context and model_name in arena_context[user_id]:
        arena_context[user_id][model_name]["collected_variables"] = {}
        arena_context[user_id][model_name]["current_variable"] = None
        arena_context[user_id][model_name]["variables_collected"] = False

def generate_variable_question_with_gemini_arena(user_id, model_name, variable_name, user_message):
    """Use Gemini to generate a contextual question for a specific variable in arena"""
    global genai, gemini_model
    
    # Use Gemini to generate the question
    try:
        # Build context from chat history
        context_parts = []
        if user_id in arena_context and model_name in arena_context[user_id] and arena_context[user_id][model_name]["chat_history"]:
            # Get last few messages for context
            recent_messages = list(arena_context[user_id][model_name]["chat_history"])[-3:]
            for msg in recent_messages:
                role = "User" if msg["role"] == "user" else "Dr. Vaani"
                context_parts.append(f"{role}: {msg['message']}")
        
        context = "\n".join(context_parts)
        
        # Create prompt for Gemini to generate a question
        prompt = f"""
You are Dr. Vaani, a friendly AI medical assistant. Your task is to generate a natural, contextual question to collect a specific piece of medical information from the user.

The variable you need to ask about is: {variable_name}

Context (conversation history):
{context}

Current user message: {user_message}

Generate a natural, conversational question to collect information about {variable_name}. 
The question should be:
1. Contextually relevant based on the conversation history
2. Natural and conversational, not robotic
3. Specific to the variable being collected
4. Easy for the user to understand and answer

Example outputs:
- For age: "Could you share your age with me?"
- For gender: "May I know your gender?"
- For symptoms_duration: "How long have you been experiencing these symptoms?"

Question:"""
        
        # Use the single Gemini model instance
        if gemini_model is not None:
            generate_content = getattr(gemini_model, 'generate_content')
            response = generate_content(prompt)
        else:
            raise Exception("Gemini model not available")
        
        # Return the generated question
        question = response.text.strip()
        return question if question else f"Please provide information about {variable_name.replace('_', ' ')}."
            
    except Exception as e:
        logger.error(f"Error in Gemini question generation: {str(e)}")
        # Return a generic question if Gemini fails
        return f"Could you please provide information about your {variable_name.replace('_', ' ')}?"

def get_arena_response(user_id, model_name, message):
    """Get response from a specific model in the arena"""
    global gemini_model, glm_client, openrouter_client
    
    # Initialize context if needed
    if user_id not in arena_context or model_name not in arena_context[user_id]:
        initialize_arena_context(user_id, model_name)
    
    # Add user message to chat history
    add_to_arena_history(user_id, model_name, "user", message)
    
    # If we're already in the middle of collecting medical variables, 
    # continue with medical consultation regardless of current message content
    if not arena_context[user_id][model_name].get("variables_collected", False):
        # If we're collecting a variable, store the user's response
        current_variable = arena_context[user_id][model_name].get("current_variable")
        if current_variable:
            # Collect the variable value
            next_variable = collect_variable_arena(user_id, model_name, current_variable, message)
            
            # If all variables are collected, provide the medical response
            if next_variable is None:
                # All variables collected, provide medical response
                return provide_medical_response_arena(user_id, model_name, message)
            else:
                # Check if we already have this information
                if next_variable in arena_context[user_id][model_name]["collected_variables"] and arena_context[user_id][model_name]["collected_variables"][next_variable]:
                    # Skip this variable and get the next one
                    next_variable = get_next_uncollected_variable_arena(user_id, model_name)
                    if next_variable is None:
                        # All variables collected, provide medical response
                        arena_context[user_id][model_name]["variables_collected"] = True
                        return provide_medical_response_arena(user_id, model_name, message)
                
                # Check if all required variables are already collected
                collected = arena_context[user_id][model_name]["collected_variables"]
                required_vars = ["age", "gender", "symptoms_duration"]
                all_required_collected = all(var in collected and collected[var] for var in required_vars)
                
                if all_required_collected:
                    # All required variables collected, provide medical response
                    arena_context[user_id][model_name]["variables_collected"] = True
                    return provide_medical_response_arena(user_id, model_name, message)
                
                # If we still need this variable, generate a question for it
                if model_name == "gemini":
                    question = generate_variable_question_with_gemini_arena(user_id, model_name, next_variable, message)
                else:
                    # For other models, use a simple question
                    question = f"Could you please provide information about your {next_variable.replace('_', ' ')}?"
                
                arena_context[user_id][model_name]["current_variable"] = next_variable
                # Add AI response to chat history
                add_to_arena_history(user_id, model_name, "assistant", question)
                return question
        else:
            # First message in conversation - check if all required variables are already provided
            collected = arena_context[user_id][model_name]["collected_variables"]
            required_vars = ["age", "gender", "symptoms_duration"]
            all_required_collected = all(var in collected and collected[var] for var in required_vars)
            
            if all_required_collected:
                # All required variables collected, provide medical response
                arena_context[user_id][model_name]["variables_collected"] = True
                return provide_medical_response_arena(user_id, model_name, message)
            else:
                # Ask for the first missing variable
                next_variable = get_next_uncollected_variable_arena(user_id, model_name)
                if next_variable:
                    if model_name == "gemini":
                        question = generate_variable_question_with_gemini_arena(user_id, model_name, next_variable, message)
                    else:
                        # For other models, use a simple question
                        question = f"Could you please provide information about your {next_variable.replace('_', ' ')}?"
                    
                    arena_context[user_id][model_name]["current_variable"] = next_variable
                    # Add AI response to chat history
                    add_to_arena_history(user_id, model_name, "assistant", question)
                    return question
                else:
                    # All variables collected, provide medical response
                    arena_context[user_id][model_name]["variables_collected"] = True
                    return provide_medical_response_arena(user_id, model_name, message)
    else:
        # Initialize context and start collecting variables
        # Check if all required variables are already provided
        collected = arena_context[user_id][model_name]["collected_variables"]
        required_vars = ["age", "gender", "symptoms_duration"]
        all_required_collected = all(var in collected and collected[var] for var in required_vars)
        
        if all_required_collected:
            # All required variables collected, provide medical response
            arena_context[user_id][model_name]["variables_collected"] = True
            return provide_medical_response_arena(user_id, model_name, message)
        else:
            # Extract all variables at once from the initial message
            # For simplicity, we'll just ask for the first missing variable
            next_variable = get_next_uncollected_variable_arena(user_id, model_name)
            if next_variable:
                if model_name == "gemini":
                    question = generate_variable_question_with_gemini_arena(user_id, model_name, next_variable, message)
                else:
                    # For other models, use a simple question
                    question = f"Could you please provide information about your {next_variable.replace('_', ' ')}?"
                
                arena_context[user_id][model_name]["current_variable"] = next_variable
                # Add AI response to chat history
                add_to_arena_history(user_id, model_name, "assistant", question)
                return question
            else:
                # All variables collected, provide medical response
                arena_context[user_id][model_name]["variables_collected"] = True
                return provide_medical_response_arena(user_id, model_name, message)

def provide_medical_response_arena(user_id, model_name, original_message):
    """Provide the final structured medical response after collecting all variables for a specific model"""
    global gemini_model
    
    # Use the system prompt for the specific model
    system_prompt = SYSTEM_PROMPTS.get(model_name, SYSTEM_PROMPTS["gemini"])
    
    # Prepare the prompt with system context
    prompt = system_prompt + f"\n\nUser concern: {original_message}"
    
    # Add patient information context
    patient_context = get_user_context_prompt_arena(user_id, model_name)
    if patient_context:
        prompt += patient_context
    
    # Add instruction about mode based on query type
    prompt += "\n\nCRITICAL INSTRUCTIONS: User has medical concerns. You MUST follow the EXACT structured format from the system prompt with these specific requirements:"
    prompt += "\n1. General Treatment - 5 bullet points"
    prompt += "\n2. Medical Treatment - 5 bullet points"
    prompt += "\n3. Precautions - 3 bullet points" 
    prompt += "\n4. Reasons - 3 bullet points"
    prompt += "\n5. When to see doctor - 2 bullet points"
    prompt += "\n6. Acknowledgement and Conclusion - 1 section"
    prompt += "\nUse the EXACT section titles without any bracketed point counts (do NOT include '(5 points)', '(3 points)', or '(2 points)')."
    prompt += "\nUse bullet points with hyphens as shown in the example."
    
    logger.info(f"Sending prompt to {model_name}: {prompt[:100]}...")  # Log first 100 chars
    
    # Generate response based on model
    try:
        if model_name == "gemini" and gemini_model is not None:
            generate_content = getattr(gemini_model, 'generate_content')
            response = generate_content(prompt)
            full_response = response.text if hasattr(response, 'text') else str(response)
        elif model_name == "glm":
            full_response = generate_glm_response(prompt)
        elif model_name == "openrouter":
            full_response = generate_openrouter_response(prompt)
        else:
            raise Exception(f"Model {model_name} not available")
    except Exception as e:
        logger.error(f"Error generating content with {model_name}: {str(e)}")
        # Return error response when model fails
        error_response = f"I'm currently experiencing technical difficulties with {model_name}. Please try again later."
        # Add AI response to chat history
        add_to_arena_history(user_id, model_name, "assistant", error_response)
        # Reset user context
        reset_arena_context(user_id, model_name)
        return error_response
    
    # Clean the response
    cleaned_response = clean_response(full_response)
    
    # Add AI response to chat history
    add_to_arena_history(user_id, model_name, "assistant", cleaned_response)
    
    # Log the complete response
    logger.info(f"Complete response from {model_name}: {cleaned_response[:100]}...")
    
    # Reset user context for next consultation
    reset_arena_context(user_id, model_name)
    
    return cleaned_response

# Import Google Generative AI with proper module access
def initialize_gemini():
    global gemini_available, client, genai, gemini_model
    
    try:
        # Try the standard import first
        import google.generativeai as genai_module  # pyright: ignore[reportMissingImports]
        genai = genai_module
        
        print("=== GEMINI INITIALIZATION DEBUG ===")
        
        # Configure the client with API key from environment
        api_key = os.getenv("GOOGLE_API_KEY")
        
        # Print the API key info for debugging (without revealing the full key)
        print(f"GOOGLE_API_KEY from os.getenv: {'FOUND' if api_key else 'NOT FOUND'}")
        
        # Validate API key format
        if not api_key:
            raise ValueError("GOOGLE_API_KEY environment variable is not set")
        
        if len(api_key) < 30:
            raise ValueError("GOOGLE_API_KEY appears to be invalid (too short)")
            
        # Initialize the client
        # Use getattr to avoid linter issues
        configure_func = getattr(genai, 'configure')
        configure_func(api_key=api_key)
        client = genai
        print("Google GenAI client configured successfully")
        logger.info("Google GenAI client configured successfully")
        
        # Create a single instance of the Gemini model for reuse
        GenerativeModel = getattr(genai, 'GenerativeModel')
        gemini_model = GenerativeModel('gemini-2.5-flash')
        print("Google GenAI model instance created successfully")
        logger.info("Google GenAI model instance created successfully")
        
        # Model initialized without blocking startup network test for faster cold starts
        print("Client initialized successfully")
        logger.info("Client initialized successfully")
        gemini_available = True

    except ImportError as e:
        # If the standard import fails, log the error
        print(f"ERROR: Google GenAI import error: {str(e)}")
        logger.error(f"Google GenAI import error: {str(e)}")
        gemini_available = False
        
    except Exception as e:
        print(f"ERROR: Google GenAI client configuration error: {str(e)}")
        logger.error(f"Google GenAI client configuration error: {str(e)}")
        gemini_available = False

# Initialize Gemini when the module loads
initialize_gemini()

print(f"=== END GEMINI INITIALIZATION DEBUG (gemini_available: {gemini_available}) ===")

# Language codes mapping
LANGUAGE_CODES = {
    'en': 'English',
    'hi': 'Hindi',
    'mr': 'Marathi'
}

# Import the translate_text function from the new module
from translate import translate_text

LANGUAGE_NAMES = {
    "en": "English",
    "hi": "Hindi",
    "mr": "Marathi",
}

def translate_full_text(text, target_language, source_language="en"):
    """Translate the entire text without skipping, cutting, or token-limiting."""
    if not text or target_language == source_language:
        return text

    # Use Gemini for full-context, zero-truncation translation when available
    if gemini_model is not None and target_language in LANGUAGE_NAMES:
        try:
            target_name = LANGUAGE_NAMES[target_language]
            source_name = LANGUAGE_NAMES.get(source_language, "English")
            translation_prompt = (
                f"Translate the ENTIRE text below from {source_name} to {target_name}.\n"
                f"CRITICAL RULES:\n"
                f"- Output ONLY the translated text, with no extra commentary.\n"
                f"- Translate EVERY single section, heading, bullet point, medicine name, dosage, and conclusion from start to finish.\n"
                f"- Do NOT summarize, shorten, skip, omit, or cut any part of the text.\n"
                f"- Preserve all line breaks and hyphenated bullet points (-) exactly.\n\n"
                f"TEXT TO TRANSLATE:\n{text}"
            )
            generate_content = getattr(gemini_model, 'generate_content')
            response = generate_content(translation_prompt)
            translated = response.text.strip() if hasattr(response, 'text') and response.text else ""
            if translated and len(translated) >= len(text) * 0.35:
                return translated
        except Exception as e:
            logger.warning(f"Gemini full-text translation failed, falling back to translate_text: {str(e)}")

    return translate_text(text, target_language, source_language)

# Load system prompt
def load_system_prompt():
    try:
        with open('system_prompt.txt', 'r', encoding='utf-8') as f:
            return f.read()
    except FileNotFoundError:
        # Fallback prompt
        return """You are Dr. Vaani, a friendly AI medical assistant. Provide helpful, direct answers to medical questions.
        
User concern: {user_message}
        
Dr. Vaani:"""

def extract_variables_with_gemini(user_id, message):
    """Use Gemini to extract all variables from user message and chat history with high accuracy"""
    global genai, gemini_model
    
    # Use Gemini to extract variables
    try:
        # Build context from chat history
        context_parts = []
        if user_id in chat_context and chat_context[user_id]["chat_history"]:
            # Get last 10 messages for better context (expanded from 5)
            recent_messages = list(chat_context[user_id]["chat_history"])[-10:]
            for msg in recent_messages:
                role = "User" if msg["role"] == "user" else "Dr. Vaani"
                context_parts.append(f"{role}: {msg['message']}")
        
        context = "\n".join(context_parts)
        
        # Create enhanced prompt for Gemini to extract variables
        prompt = f"""
You are an expert medical information extractor and conversational assistant. Your task is to analyze the user's message and extract ALL specific medical variables with extreme precision from a SINGLE message.

Context (conversation history):
{context}

Current user message: {message}

Extract the following variables if present in the message or context:
1. age: Patient's age in years (number only) - Look for phrases like "my X year old son/daughter", "X years old", "I'm 20 years old", "20 year old", "20 yrs", etc.
2. gender: Patient's gender (Male/Female/Other) - Look for words like "male", "female", "man", "woman", "boy", "girl", "son" (implies Male), or "daughter" (implies Female)
3. symptoms_duration: How long the patient has been experiencing symptoms (be very specific, e.g., "since yesterday", "3 days", "since this morning")
4. recent_medical_history: Any recent medical history related to symptoms
5. allergies: Any allergies related to the symptoms
6. chronic_diseases: Any chronic diseases related to the symptoms
7. symptom_specifications: Detailed specifications about the symptoms
8. more_details: Any additional relevant information

CRITICAL INSTRUCTIONS:
- Extract ALL information from the SINGLE current message - do not wait for multiple messages
- For a message like "im 20 , male", extract BOTH age=20 AND gender=Male
- For a message like "my 5 year old son has fever", extract age=5 AND gender=Male
- For a message like "hello my 7 year daughter is having running nose", extract age=7 AND gender=Female (the patient is the child, not the parent)
- Extract information with extreme precision and accuracy
- When someone says "my son" or "my daughter", they are referring to their child as the patient, not themselves
- The person seeking medical advice may be a parent or guardian asking about their child's symptoms
- If a variable is not clearly stated, do not guess - leave it out
- Respond ONLY in JSON format with the extracted variables
- If no variables can be extracted, return an empty JSON object {{}}
- Additionally, if you need to ask the user for more information, suggest a natural, conversational question that would help collect the missing information

Example response formats:
For message "im 20 , male":
{{
  "age": "20",
  "gender": "Male"
}}

For message "my 5 year old son has fever":
{{
  "age": "5",
  "gender": "Male",
  "symptom_specifications": "fever"
}}

For message "hello my 7 year daughter is having running nose":
{{
  "age": "7",
  "gender": "Female",
  "symptom_specifications": "running nose"
}}

For message "I have headache since yesterday":
{{
  "symptoms_duration": "since yesterday",
  "symptom_specifications": "headache"
}}

For message "im having throat ulcers my age is 20 years, my gender is male, im having symptoms since past 12 hours":
{{
  "age": "20",
  "gender": "Male",
  "symptoms_duration": "since past 12 hours",
  "symptom_specifications": "throat ulcers"
}}

JSON Response:"""
        
        # Use the single Gemini model instance
        if gemini_model is not None:
            generate_content = getattr(gemini_model, 'generate_content')
            response = generate_content(prompt)
        else:
            raise Exception("Gemini model not available")
        
        # Enhanced JSON parsing with multiple fallback strategies
        import json
        import re
        
        try:
            response_text = response.text.strip()
            
            # Strategy 1: Direct JSON parsing
            try:
                extracted = json.loads(response_text)
                return extracted
            except json.JSONDecodeError:
                pass
            
            # Strategy 2: Extract JSON from markdown code blocks
            json_match = re.search(r'```json\s*({.*?})\s*```', response_text, re.DOTALL)
            if json_match:
                try:
                    extracted = json.loads(json_match.group(1))
                    return extracted
                except json.JSONDecodeError:
                    pass
            
            # Strategy 3: Extract JSON-like object using regex
            json_pattern = r'\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}'
            json_matches = re.findall(json_pattern, response_text)
            
            for json_str in json_matches:
                try:
                    extracted = json.loads(json_str)
                    if isinstance(extracted, dict) and any(key in extracted for key in REQUIRED_VARIABLES):
                        return extracted
                except json.JSONDecodeError:
                    continue
            
            # Strategy 4: Try to parse as Python literal (safer than eval)
            try:
                import ast
                parsed = ast.literal_eval(response_text)
                if isinstance(parsed, dict):
                    return parsed
            except (ValueError, SyntaxError):
                pass
            
            # If all strategies fail, log the response for debugging
            logger.warning(f"Gemini variable extraction failed - response: {response_text[:200]}...")
            return {}
            
        except Exception as e:
            logger.error(f"Error processing Gemini response: {str(e)}")
            return {}
            
    except Exception as e:
        logger.error(f"Error in Gemini variable extraction: {str(e)}")
        # Return empty dict if Gemini fails
        return {}


def generate_contextual_response_with_gemini(user_id, user_message, extracted_variables):
    """Use Gemini to generate a smart contextual response based on conversation history and extracted variables"""
    global genai, gemini_model
    
    try:
        # Build comprehensive context from chat history
        context_parts = []
        if user_id in chat_context and chat_context[user_id]["chat_history"]:
            # Get last 15 messages for deeper context (expanded from 10 to 15)
            recent_messages = list(chat_context[user_id]["chat_history"])[-15:]
            for msg in recent_messages:
                role = "User" if msg["role"] == "user" else "Dr. Vaani"
                context_parts.append(f"{role}: {msg['message']}")
        
        conversation_context = "\n".join(context_parts)
        
        # Create prompt for contextual response generation
        prompt = f"""
You are Dr. Vaani, an expert AI medical assistant with advanced conversational intelligence. Your task is to generate a smart, contextual response that acknowledges the user's input and guides the conversation naturally.

Conversation History:
{conversation_context}

Current User Message: {user_message}

Extracted Variables: {extracted_variables}

Generate a contextual response that:
1. Acknowledges what the user just said
2. Shows understanding of the extracted medical information
3. Naturally guides the conversation toward collecting missing required variables (age, gender, symptoms_duration)
4. Maintains a friendly, conversational tone
5. Avoids sounding robotic or repetitive

Examples of smart contextual responses:

If user says "I have a headache" and we have age=25, gender=Male but no duration:
"I understand you're experiencing a headache at 25 years old. How long have you been dealing with this headache?"

If user says "My daughter has a fever" and we have age=8, gender=Female but no duration:
"I see your 8-year-old daughter has a fever. When did this fever start?"

If user provides complete information:
"Thank you for sharing all the details about your symptoms. Let me analyze this information and provide you with comprehensive medical guidance."

Current Contextual Response:"""
        
        # Use the single Gemini model instance
        if gemini_model is not None:
            generate_content = getattr(gemini_model, 'generate_content')
            response = generate_content(prompt)
        else:
            raise Exception("Gemini model not available")
        
        # Return the generated contextual response
        contextual_response = response.text.strip()
        return contextual_response if contextual_response else None
            
    except Exception as e:
        logger.error(f"Error in contextual response generation: {str(e)}")
        return None

def generate_variable_question_with_gemini(user_id, variable_name, user_message):
    """Use Gemini to generate a contextual question for a specific variable"""
    global genai, gemini_model
    
    # Use Gemini to generate the question
    try:
        # Build context from chat history
        context_parts = []
        if user_id in chat_context and chat_context[user_id]["chat_history"]:
            # Get last few messages for context
            recent_messages = list(chat_context[user_id]["chat_history"])[-5:]
            for msg in recent_messages:
                role = "User" if msg["role"] == "user" else "Dr. Vaani"
                context_parts.append(f"{role}: {msg['message']}")
        
        context = "\n".join(context_parts)
        
        # Create prompt for Gemini to generate a question
        prompt = f"""
You are an expert medical conversational assistant. Your task is to generate a natural, contextual question to collect a specific piece of medical information from the user.

The variable you need to ask about is: {variable_name}

Context (conversation history):
{context}

Current user message: {user_message}

Generate a natural, conversational question to collect information about {variable_name}. 
The question should be:
1. Contextually relevant based on the conversation history
2. Natural and conversational, not robotic
3. Specific to the variable being collected
4. Easy for the user to understand and answer

Example outputs:
- For age: "Could you share your age with me?"
- For gender: "May I know your gender?"
- For symptoms_duration: "How long have you been experiencing these symptoms?"

Question:"""
        
        # Use the single Gemini model instance
        if gemini_model is not None:
            generate_content = getattr(gemini_model, 'generate_content')
            response = generate_content(prompt)
        else:
            raise Exception("Gemini model not available")
        
        # Return the generated question
        question = response.text.strip()
        return question if question else f"Please provide information about {variable_name.replace('_', ' ')}."
            
    except Exception as e:
        logger.error(f"Error in Gemini question generation: {str(e)}")
        # Return a generic question if Gemini fails
        return f"Could you please provide information about your {variable_name.replace('_', ' ')}?"

# Context window functions for variable collection & production-grade per-chat memory
def initialize_user_context(user_id):
    """Initialize isolated per-thread memory context."""
    chat_context[user_id] = {
        "chat_history": deque(maxlen=40),  # Sliding window of recent messages in this chat
        "memory_summary": "",              # Rolling long-term clinical summary (prevents goldfishing)
        "active_topic": "",                # Primary clinical topic of this thread
        "collected_variables": {},
        "last_consultation_profile": {},   # Persistent patient profile for this chat
        "scanned_medicines": [],           # Medicine strips scanned in this chat
        "visual_assessments": [],          # Visual symptom / wound / burn evaluations in this chat
        "region_context": {},              # Detected user region + verified local helplines
        "last_medicines": [],
        "current_variable": None,
        "variables_collected": False,
        "turns_since_summary": 0,
    }


def _merge_profile_dicts(base_profile, incoming_profile):
    """Merge patient profiles without overwriting known facts with empty values."""
    merged = dict(base_profile or {})
    if isinstance(incoming_profile, dict):
        for k, v in incoming_profile.items():
            if v is None:
                continue
            v_str = ", ".join(str(x) for x in v if x) if isinstance(v, list) else str(v).strip()
            if v_str and v_str.lower() not in ("undefined", "null"):
                merged[k] = v_str
    return merged


def sync_client_memory(
    user_id,
    client_history=None,
    client_profile=None,
    client_summary=None,
    region_context=None,
):
    """Reconcile backend thread context with client/Neon-persisted memory across serverless cold starts."""
    if user_id not in chat_context:
        initialize_user_context(user_id)

    ctx = chat_context[user_id]

    if isinstance(client_history, list) and client_history:
        valid_items = [
            {
                "role": str(item["role"]).strip().lower(),
                "message": str(item["content"])[:2500],
            }
            for item in client_history[-36:]
            if isinstance(item, dict) and item.get("role") and item.get("content")
        ]
        # Replace/hydrate whenever serverless memory is empty OR client has more complete thread history
        if len(valid_items) > len(ctx["chat_history"]):
            ctx["chat_history"] = deque(valid_items, maxlen=40)

    if isinstance(client_profile, dict) and client_profile:
        ctx["last_consultation_profile"] = _merge_profile_dicts(
            ctx.get("last_consultation_profile", {}),
            client_profile,
        )

    if isinstance(client_summary, str) and client_summary.strip():
        existing_summary = ctx.get("memory_summary", "").strip()
        if len(client_summary.strip()) > len(existing_summary):
            ctx["memory_summary"] = client_summary.strip()[:1600]

    if isinstance(region_context, dict) and region_context:
        ctx["region_context"] = region_context


def _format_region_helplines_prompt(region_context):
    """Format verified regional helpline context so Dr. Vaani cites accurate local numbers in chat."""
    if not isinstance(region_context, dict) or not region_context:
        return ""
    region_label = region_context.get("region_label") or region_context.get("country_name") or ""
    helplines = region_context.get("helplines") or []
    if not region_label and not helplines:
        return ""

    lines = []
    if region_label:
        lines.append(f"Detected Patient Region: {region_label}")
    if isinstance(helplines, list) and helplines:
        lines.append("Verified Regional Consultation & Emergency Helplines (include relevant numbers naturally when advising urgent care or teleconsultation):")
        for h in helplines[:6]:
            if not isinstance(h, dict):
                continue
            name = h.get("name", "")
            number = h.get("number", "")
            desc = h.get("description", "")
            hours = h.get("hours", "")
            if name and number:
                lines.append(f"- {name}: {number} ({hours or 'Active'}) — {desc}")
    return "\n".join(lines)


def get_conversation_memory_prompt(user_id):
    """Build complete 3-tier chat-specific memory block (rolling summary + pinned profile + scanned strips + recent turns + local helplines)."""
    if user_id not in chat_context:
        return ""
    ctx = chat_context[user_id]
    parts = []

    memory_summary = (ctx.get("memory_summary") or "").strip()
    if memory_summary:
        parts.append(
            "Long-Term Chat Memory Summary (facts established earlier in THIS conversation — NEVER forget these):\n"
            + memory_summary
        )

    profile = ctx.get("last_consultation_profile") or {}
    if profile:
        prof_lines = [
            f"- {k.replace('_', ' ').title()}: {v}"
            for k, v in profile.items()
            if v and str(v).strip()
        ]
        if prof_lines:
            parts.append("Persistent Patient Profile in This Chat:\n" + "\n".join(prof_lines))

    scanned = ctx.get("scanned_medicines") or []
    if scanned:
        scan_lines = []
        for s in scanned[-5:]:
            brand = s.get("brand_name") or "Medicine"
            salts = ", ".join(s.get("compositions") or [])
            use = s.get("therapeutic_use") or ""
            scan_lines.append(f"- {brand} ({salts}){f' — {use}' if use else ''}")
        if scan_lines:
            parts.append("Medicine Strips Scanned Earlier in This Chat:\n" + "\n".join(scan_lines))

    visuals = ctx.get("visual_assessments") or []
    if visuals:
        vis_lines = []
        for v in visuals[-4:]:
            cat = v.get("detected_category", "visual symptom").replace("_", " ")
            urg = v.get("urgency_label") or v.get("urgency_level") or ""
            summ = v.get("concise_summary") or ""
            alert = v.get("patient_risk_alert") or ""
            vis_lines.append(
                f"- [{urg}] {cat}: {summ}" + (f" (Risk alert: {alert})" if alert else "")
            )
        if vis_lines:
            parts.append("Visual Symptom / Wound / Burn Assessments Earlier in This Chat:\n" + "\n".join(vis_lines))

    region_block = _format_region_helplines_prompt(ctx.get("region_context"))
    if region_block:
        parts.append(region_block)

    history = list(ctx.get("chat_history", []))
    if history:
        recent = history[-16:]
        hist_lines = [f"{h['role'].upper()}: {h['message'][:1200]}" for h in recent]
        parts.append("Recent Conversation Turns in This Chat:\n" + "\n".join(hist_lines))

    if not parts:
        return ""

    header = (
        "\n\n=== CHAT-SPECIFIC MEMORY (DO NOT GOLDFISH) ===\n"
        "You have full continuity for this specific chat thread. Always remember the patient's age, gender, "
        "allergies, chronic conditions, prior symptoms, scanned medicine strips, and advice already given above. "
        "Never ask again for details already provided unless the user asks about a different family member.\n\n"
    )
    return header + "\n\n".join(parts) + "\n=== END CHAT MEMORY ==="


def _update_rolling_memory_summary(user_id, clerk_user_id=None, conversation_id=None, force=False):
    """Compress & update the thread's rolling clinical memory summary so long chats never lose earlier facts."""
    if user_id not in chat_context:
        return ""
    ctx = chat_context[user_id]
    history = list(ctx.get("chat_history", []))
    profile = ctx.get("last_consultation_profile") or {}
    scanned = ctx.get("scanned_medicines") or []
    visuals = ctx.get("visual_assessments") or []

    ctx["turns_since_summary"] = ctx.get("turns_since_summary", 0) + 1
    existing_summary = (ctx.get("memory_summary") or "").strip()

    # Update after consultations (force=True), when thread crosses 4 messages without summary, or every 4 turns
    should_update = force or (len(history) >= 4 and (not existing_summary or ctx["turns_since_summary"] >= 4))
    if not should_update:
        return existing_summary

    new_summary = existing_summary
    if gemini_model is not None and (len(history) >= 2 or visuals):
        try:
            recent_transcript = "\n".join(
                f"{h['role'].upper()}: {str(h['message'])[:650]}" for h in history[-14:]
            )
            profile_str = json.dumps(profile, ensure_ascii=False) if profile else "{}"
            scanned_str = json.dumps(scanned[-4:], ensure_ascii=False) if scanned else "[]"
            visuals_str = json.dumps(visuals[-3:], ensure_ascii=False) if visuals else "[]"
            summary_prompt = (
                "Update the concise clinical memory summary for this specific patient chat thread.\n"
                "Preserve EVERY critical persistent fact so the doctor never forgets:\n"
                "- Patient demographics (age, gender) and who the patient is\n"
                "- Allergies, chronic conditions, and medical history\n"
                "- Symptoms timeline, severity, duration, and changes over time\n"
                "- Visual wound/burn/skin photo assessments and urgency warnings\n"
                "- Scanned medicine strips, medicines discussed, dosages, or generics recommended\n"
                "- Key clinical guidance and open follow-up questions\n\n"
                f"Existing Summary:\n{existing_summary or '(None yet)'}\n\n"
                f"Known Patient Profile:\n{profile_str}\n\n"
                f"Visual Photo Evaluations:\n{visuals_str}\n\n"
                f"Scanned Strips:\n{scanned_str}\n\n"
                f"Recent Messages:\n{recent_transcript}\n\n"
                "Write a tight, factual bullet-point clinical memory summary (max 150 words, plain text, no markdown bolding)."
            )
            generate_content = getattr(gemini_model, 'generate_content')
            resp = generate_content(summary_prompt)
            candidate = (resp.text if hasattr(resp, "text") and resp.text else "").strip()
            candidate = candidate.replace("**", "").replace("##", "").strip()
            if candidate and len(candidate) >= 20:
                new_summary = candidate[:1500]
        except Exception as sum_err:
            logger.warning(f"Rolling memory summary fallback used: {sum_err}")

    if not new_summary:
        # Deterministic fallback summary if Gemini was unavailable
        fallback_bits = []
        if profile:
            fallback_bits.append(
                "Profile: " + ", ".join(f"{k}={v}" for k, v in profile.items() if v)
            )
        if visuals:
            fallback_bits.append(
                "Visual findings: " + ", ".join(v.get("concise_summary", "")[:120] for v in visuals[-2:] if v.get("concise_summary"))
            )
        if scanned:
            fallback_bits.append(
                "Scanned strips: " + ", ".join(s.get("brand_name", "Medicine") for s in scanned[-3:])
            )
        user_turns = [h["message"][:160] for h in history if h.get("role") == "user"][-4:]
        if user_turns:
            fallback_bits.append("Recent concerns: " + " | ".join(user_turns))
        new_summary = " ; ".join(fallback_bits)[:1200]

    ctx["memory_summary"] = new_summary
    ctx["turns_since_summary"] = 0

    if clerk_user_id and conversation_id and neon_db.is_db_configured():
        try:
            neon_db.update_conversation(
                clerk_user_id,
                conversation_id,
                summary=new_summary,
                patient_profile=profile if profile else None,
            )
        except Exception as db_err:
            logger.warning(f"Failed persisting rolling memory summary to Neon: {db_err}")

    return new_summary


DIFFERENT_PATIENT_PATTERNS = [
    r"\b(?:my|for my|about my)\s+(?:mom|mother|dad|father|son|daughter|child|kid|baby|infant|wife|husband|spouse|brother|sister|grandmother|grandfather|grandma|grandpa|friend|parent|parents)\b",
    r"\basking for (?:someone else|another person|a friend|my family)\b",
    r"\bdifferent patient\b",
]

FOLLOWUP_CUE_PATTERNS = [
    r"\b(?:can i|should i|is it safe|what if|how long|how many|how often|dosage|dose|side effect|side effects|alternative|generic|cheaper|replace|switch|instead of|with this|take it|take this|after food|before food|empty stomach|still have|still having|getting worse|got worse|better now|not working|didn't work|did not work|i scanned|scanned|about this medicine|this tablet|this strip|what about|explain|clarify|remind me|earlier|you said|you mentioned)\b",
]


def _is_different_patient_query(message_text):
    text = (message_text or "").lower()
    return any(re.search(pat, text) for pat in DIFFERENT_PATIENT_PATTERNS)


def _has_established_thread_memory(user_id):
    if user_id not in chat_context:
        return False
    ctx = chat_context[user_id]
    profile = ctx.get("last_consultation_profile") or {}
    has_core_profile = bool(profile.get("age") and profile.get("gender"))
    has_summary = bool((ctx.get("memory_summary") or "").strip())
    has_scanned = bool(ctx.get("scanned_medicines"))
    has_visuals = bool(ctx.get("visual_assessments"))
    # Exclude the single welcome message; check if at least 1 prior consultation/exchange occurred
    assistant_turns = [h for h in ctx.get("chat_history", []) if h.get("role") == "assistant"]
    return has_core_profile or has_summary or has_scanned or has_visuals or len(assistant_turns) >= 2


def _classify_topic_relation(user_id, processed_message):
    """Distinguish whether a new message in an active chat is related follow-up, a clinically related new symptom, or an unrelated topic to avoid clutter."""
    default_result = {
        "relation": "related_followup",
        "is_unrelated": False,
        "previous_topic": "",
        "new_topic": "",
        "suggested_title": "",
        "reason": "",
    }
    if user_id not in chat_context or not processed_message or len(processed_message.strip()) < 4:
        return default_result

    ctx = chat_context[user_id]
    # Look at prior turns (excluding the brand-new message just appended)
    history = list(ctx.get("chat_history", []))
    prior_user_msgs = [h["message"] for h in history[:-1] if h.get("role") == "user"]
    prior_summary = (ctx.get("memory_summary") or "").strip()
    active_topic = (ctx.get("active_topic") or "").strip()
    visuals = ctx.get("visual_assessments") or []

    # Do not classify on the very first substantive turn of a chat
    if not prior_user_msgs and not prior_summary and not visuals:
        return default_result

    # Fast bypass for obvious follow-up cues referring back to the active thread
    msg_lower = processed_message.lower().strip()
    if any(re.search(pat, msg_lower) for pat in FOLLOWUP_CUE_PATTERNS) and not _is_different_patient_query(msg_lower):
        # Still allow classification if the user explicitly pivots ("by the way", "different question", "unrelated", "another question")
        if not re.search(r"\b(?:by the way|btw|unrelated|different question|another question|completely different|separate question|also can you tell me about|on a different note)\b", msg_lower):
            return default_result

    if gemini_model is None:
        return default_result

    try:
        thread_context_bits = []
        if active_topic:
            thread_context_bits.append(f"Primary Topic: {active_topic}")
        if prior_summary:
            thread_context_bits.append(f"Clinical Summary: {prior_summary[:550]}")
        if visuals:
            last_v = visuals[-1]
            thread_context_bits.append(f"Visual Case: {last_v.get('concise_summary', '')[:200]}")
        if prior_user_msgs:
            thread_context_bits.append("Earlier User Messages: " + " | ".join(m[:160] for m in prior_user_msgs[-3:]))

        prompt = (
            "You are a clinical conversation router keeping medical chat threads clean and uncluttered.\n"
            "Compare the EXISTING chat thread topic with the NEW user message and classify their relationship:\n"
            "- \"related_followup\": Directly continues the existing case (questions about its medicines, dosage, healing, side effects, red flags, clarifying details, or follow-up).\n"
            "- \"related_new_symptom\": A new symptom that is plausibly clinically connected to the existing case (e.g., fever or red streaks developing after a foot burn, nausea after taking the prescribed antibiotic, dizziness during viral fever).\n"
            "- \"unrelated_topic\": A completely separate medical issue for a different body system/person (e.g., asking about dandruff, toothache, skincare, or a family member's cold inside a foot-burn wound thread) OR a non-medical off-topic question.\n\n"
            f"EXISTING THREAD:\n{chr(10).join(thread_context_bits)}\n\n"
            f"NEW USER MESSAGE:\n{processed_message[:500]}\n\n"
            "Return ONLY valid JSON (no markdown fences):\n"
            "{\n"
            '  "relation": "related_followup" | "related_new_symptom" | "unrelated_topic",\n'
            '  "previous_topic": short 2-5 word label of the existing thread (e.g. "Foot Burn Wound"),\n'
            '  "new_topic": short 2-5 word label of the new message (e.g. "Scalp Dandruff"),\n'
            '  "suggested_title": clean 3-5 word chat title if spun into a new chat,\n'
            '  "reason": 1 crisp sentence explaining why it is related or separate\n'
            "}"
        )
        generate_content = getattr(gemini_model, 'generate_content')
        resp = generate_content(prompt)
        raw = (resp.text if hasattr(resp, "text") and resp.text else "").strip()
        m = re.search(r'\{.*\}', raw, re.DOTALL)
        if m:
            parsed = json.loads(m.group())
            rel = parsed.get("relation")
            if rel in ("related_followup", "related_new_symptom", "unrelated_topic"):
                prev_topic = str(parsed.get("previous_topic") or active_topic or "Current Consultation").strip()[:60]
                if not active_topic and prev_topic:
                    ctx["active_topic"] = prev_topic
                return {
                    "relation": rel,
                    "is_unrelated": rel == "unrelated_topic",
                    "previous_topic": prev_topic,
                    "new_topic": str(parsed.get("new_topic") or "").strip()[:60],
                    "suggested_title": str(parsed.get("suggested_title") or parsed.get("new_topic") or "New Consultation").strip()[:80],
                    "reason": str(parsed.get("reason") or "").strip()[:180],
                }
    except Exception as rel_err:
        logger.warning(f"Topic relation classification skipped: {rel_err}")

    return default_result


def _should_answer_as_memory_followup(user_id, processed_message):
    """Decide whether a message in an active thread should be answered directly with full memory instead of re-opening the intake form."""
    if not _has_established_thread_memory(user_id):
        return False
    if _is_different_patient_query(processed_message):
        return False
    text = (processed_message or "").lower().strip()
    if any(re.search(pat, text) for pat in FOLLOWUP_CUE_PATTERNS):
        return True
    # If profile (age + gender) is already established in this thread, treat short questions & follow-ups conversationally
    profile = chat_context[user_id].get("last_consultation_profile") or {}
    if profile.get("age") and profile.get("gender"):
        return True
    return False


def _prefill_variables_from_thread_profile(user_id):
    """Pre-fill collected_variables from persistent chat profile so the bot never re-asks age/gender/allergies."""
    if user_id not in chat_context:
        return
    profile = chat_context[user_id].get("last_consultation_profile") or {}
    collected = chat_context[user_id].get("collected_variables", {})
    carry_fields = [
        "age",
        "gender",
        "allergies",
        "chronic_diseases",
        "recent_medical_history",
    ]
    for field in carry_fields:
        if (field not in collected or not collected[field]) and profile.get(field):
            collected[field] = str(profile[field])


def add_to_chat_history(user_id, role, message):
    """Add a message to the user's chat history"""
    if user_id not in chat_context:
        initialize_user_context(user_id)
    
    chat_context[user_id]["chat_history"].append({
        "role": role,
        "message": message
    })

def get_next_uncollected_variable(user_id):
    """Get the next variable that needs to be collected"""
    if user_id not in chat_context:
        initialize_user_context(user_id)
    
    collected = chat_context[user_id]["collected_variables"]
    
    # Prioritize required variables
    required_vars = ["age", "gender", "symptoms_duration"]
    for variable in required_vars:
        if variable not in collected or not collected[variable]:
            return variable
    
    # Then check other variables
    for variable in REQUIRED_VARIABLES:
        if variable not in collected or not collected[variable]:
            return variable
    
    return None

def collect_variable(user_id, variable, value):
    """Collect a variable value from the user"""
    if user_id not in chat_context:
        initialize_user_context(user_id)
    
    # Skip optional variables if user says "No" or similar
    if variable in ["recent_medical_history", "allergies", "chronic_diseases"] and value.lower() in ["no", "nope", "none", "nothing", "n/a", "na", "n"]:
        value = "None reported"
    
    chat_context[user_id]["collected_variables"][variable] = value
    
    # Check if all required variables are collected
    next_var = get_next_uncollected_variable(user_id)
    if next_var is None:
        chat_context[user_id]["variables_collected"] = True
    
    return next_var

def get_user_context_prompt(user_id):
    """Generate a prompt with the collected user context"""
    if user_id not in chat_context:
        return ""
    
    variables = _merge_profile_dicts(
        chat_context[user_id].get("last_consultation_profile", {}),
        chat_context[user_id].get("collected_variables", {}),
    )
    context_parts = []
    
    for variable in REQUIRED_VARIABLES:
        if variable in variables and variables[variable]:
            # Format variable name for readability
            formatted_name = variable.replace("_", " ").title()
            context_parts.append(f"{formatted_name}: {variables[variable]}")
    
    if context_parts:
        return "\n\nPatient Information:\n" + "\n".join(context_parts)
    
    return ""

def reset_user_context(user_id):
    """Preserve persistent profile & thread memory while resetting per-form collection flags."""
    if user_id in chat_context:
        collected = chat_context[user_id].get("collected_variables", {})
        if collected:
            prev_profile = chat_context[user_id].get("last_consultation_profile", {})
            chat_context[user_id]["last_consultation_profile"] = _merge_profile_dicts(prev_profile, collected)
        chat_context[user_id]["collected_variables"] = {}
        chat_context[user_id]["current_variable"] = None
        chat_context[user_id]["variables_collected"] = False

def provide_medical_response(user_id, original_message, response_language, source_language):
    """Provide the final structured medical response after collecting all variables"""
    global gemini_model

    prompt, _, _ = _build_medical_prompt(user_id, original_message)
    logger.info(f"Sending prompt to Gemini: {prompt[:100]}...")
    
    # Generate response using Gemini (non-streaming for better language detection)
    try:
        # Use the single Gemini model instance
        if gemini_model is not None:
            generate_content = getattr(gemini_model, 'generate_content')
            response = generate_content(prompt)  # Non-streaming for full response
        else:
            raise Exception("Gemini model not available")
    except Exception as e:
        logger.error(f"Error generating content with Gemini: {str(e)}")
        # Return error response when Gemini fails
        error_response = "I'm currently experiencing technical difficulties. Please try again later."
        # Add AI response to chat history
        add_to_chat_history(user_id, "assistant", error_response)
        # Reset user context
        reset_user_context(user_id)
        return Response(error_response, mimetype='text/plain')
    
    # Get the full response text
    full_response = response.text if hasattr(response, 'text') else str(response)
    
    # Clean the response
    cleaned_response = clean_response(full_response)
    
    # Add AI response to chat history
    add_to_chat_history(user_id, "assistant", cleaned_response)
    
    # Log the complete response
    logger.info(f"Complete response: {cleaned_response[:100]}...")
    
    # Reset user context for next consultation
    reset_user_context(user_id)
    
    # Translate the entire response if needed - no limits on translation
    if response_language != 'en':
        translated_response = translate_full_text(cleaned_response, response_language)
        logger.info(f"Translated response to {response_language}: {translated_response[:100]}...")
        return Response(translated_response, mimetype='text/plain')
    
    return Response(cleaned_response, mimetype='text/plain')


def _get_patient_allergies_and_chronic(user_id):
    """Extract allergies and chronic diseases from current or persistent profile."""
    if user_id not in chat_context:
        return "", ""
    collected = chat_context[user_id].get("collected_variables", {})
    persistent = chat_context[user_id].get("last_consultation_profile", {})
    allergies = collected.get("allergies") or persistent.get("allergies") or ""
    chronic = collected.get("chronic_diseases") or persistent.get("chronic_diseases") or ""
    return str(allergies), str(chronic)


CONFLICT_RULES = [
    {
        "salts": ["ibuprofen", "diclofenac", "aceclofenac", "aspirin", "naproxen", "nimesulide", "ketorolac", "piroxicam", "mefenamic"],
        "conditions": ["asthma", "gastritis", "ulcer", "acidity", "gerd", "kidney", "renal", "hypertension", "blood pressure"],
        "allergy_terms": ["nsaid", "aspirin", "ibuprofen", "diclofenac", "painkiller"],
        "reason_condition": "NSAIDs can trigger bronchospasm in asthma, irritate stomach lining/ulcers, or raise blood pressure.",
        "reason_allergy": "Matches reported NSAID/painkiller allergy.",
    },
    {
        "salts": ["amoxycillin", "amoxicillin", "ampicillin", "clavulanic", "cefixime", "cefuroxime", "cephalexin", "cefpodoxime", "penicillin"],
        "conditions": [],
        "allergy_terms": ["penicillin", "amoxicillin", "amoxycillin", "beta-lactam", "antibiotic", "drug"],
        "reason_condition": "",
        "reason_allergy": "Beta-lactam / Penicillin-class antibiotic — potential allergy conflict.",
    },
    {
        "salts": ["paracetamol", "acetaminophen"],
        "conditions": ["liver", "hepatic", "cirrhosis", "hepatitis"],
        "allergy_terms": ["paracetamol", "acetaminophen"],
        "reason_condition": "Use cautiously in liver conditions; avoid exceeding safe daily dose.",
        "reason_allergy": "Matches reported Paracetamol allergy.",
    },
    {
        "salts": ["phenylephrine", "pseudoephedrine", "oxymetazoline", "xylometazoline"],
        "conditions": ["hypertension", "blood pressure", "heart", "cardiac", "thyroid"],
        "allergy_terms": ["decongestant", "phenylephrine"],
        "reason_condition": "Decongestants can elevate blood pressure and heart rate.",
        "reason_allergy": "Matches reported decongestant sensitivity.",
    },
    {
        "salts": ["dexamethasone", "prednisolone", "betamethasone", "methylprednisolone", "hydrocortisone"],
        "conditions": ["diabetes", "blood sugar", "hypertension", "ulcer", "gastritis"],
        "allergy_terms": ["steroid", "corticosteroid"],
        "reason_condition": "Steroids can spike blood glucose in diabetes and raise blood pressure.",
        "reason_allergy": "Matches reported steroid allergy.",
    },
    {
        "salts": ["azithromycin", "erythromycin", "clarithromycin"],
        "conditions": ["heart", "arrhythmia", "liver"],
        "allergy_terms": ["azithromycin", "macrolide", "antibiotic"],
        "reason_condition": "Macrolides require caution with cardiac rhythm or liver conditions.",
        "reason_allergy": "Matches reported macrolide/antibiotic allergy.",
    },
    {
        "salts": ["cetirizine", "levocetirizine", "chlorpheniramine", "diphenhydramine", "loratadine"],
        "conditions": ["glaucoma", "prostate"],
        "allergy_terms": ["antihistamine", "cetirizine"],
        "reason_condition": "Antihistamines may cause drowsiness or urinary retention in prostate/glaucoma.",
        "reason_allergy": "Matches reported antihistamine allergy.",
    },
]


def check_medicine_conflicts(medicines, allergies_str="", chronic_str=""):
    """Cross-check each medicine's composition against user allergies and chronic diseases."""
    allergies_lower = (allergies_str or "").lower()
    chronic_lower = (chronic_str or "").lower()
    ignore_vals = {"", "none", "none reported", "no", "na", "n/a"}
    has_allergy_info = allergies_lower.strip() not in ignore_vals
    has_chronic_info = chronic_lower.strip() not in ignore_vals

    results = []
    for med in medicines:
        if not isinstance(med, dict):
            continue
        name = med.get("name", "")
        comp1 = (med.get("short_composition1") or "").strip()
        comp2 = (med.get("short_composition2") or "").strip()
        composition = " + ".join([c for c in (comp1, comp2) if c])
        comp_lower = f"{name} {composition}".lower()

        warnings = []
        for rule in CONFLICT_RULES:
            if any(salt in comp_lower for salt in rule["salts"]):
                if has_allergy_info and any(term in allergies_lower for term in rule["allergy_terms"]):
                    warnings.append(rule["reason_allergy"])
                if has_chronic_info:
                    matched_conds = [cond for cond in rule["conditions"] if cond in chronic_lower]
                    if matched_conds:
                        warnings.append(f"{rule['reason_condition']} (Profile: {', '.join(matched_conds)})")

        # Direct salt name in allergy string
        if has_allergy_info:
            for comp in (comp1, comp2):
                base_salt = re.sub(r'\(.*?\)', '', comp).strip().lower()
                if len(base_salt) > 3 and base_salt in allergies_lower:
                    msg = f"Contains {base_salt.title()}, which matches your listed allergy."
                    if msg not in warnings:
                        warnings.append(msg)

        is_safe = len(warnings) == 0
        results.append({
            "name": name,
            "composition": composition or "Standard formulation",
            "manufacturer": med.get("manufacturer_name", ""),
            "price": med.get("price(₹)"),
            "status": "safe" if is_safe else "caution",
            "badge": "Verified Safe for Your Profile" if is_safe else "Conflict Warning",
            "reason": "" if is_safe else " ".join(warnings),
        })

    return results


def _get_symptoms_and_medicines(user_id, original_message=""):
    """Get symptoms string, fetched medicine list, medicine names, and conflict safety results."""
    symptoms_info = ""
    if user_id in chat_context and "collected_variables" in chat_context[user_id]:
        variables = chat_context[user_id]["collected_variables"]
        if "symptom_specifications" in variables and variables["symptom_specifications"] and variables["symptom_specifications"] != "None reported":
            symptoms_info = variables["symptom_specifications"]
        elif "more_details" in variables and variables["more_details"] and variables["more_details"] != "None reported":
            symptoms_info = variables["more_details"]
    if not symptoms_info and original_message:
        symptoms_info = original_message

    relevant_medicines = search_indian_medicines_for_symptoms(symptoms_info, max_results=5) if symptoms_info else []
    medicine_names = [m["name"] for m in relevant_medicines if isinstance(m, dict) and m.get("name")]
    allergies_str, chronic_str = _get_patient_allergies_and_chronic(user_id)
    medicine_safety = check_medicine_conflicts(relevant_medicines, allergies_str, chronic_str)
    return symptoms_info, relevant_medicines, medicine_names, medicine_safety


def _build_medical_prompt(user_id, original_message):
    """Build the full medical consultation prompt from user context, chat memory, and dataset suggestions."""
    prompt = SYSTEM_PROMPT.format(user_message=original_message)
    patient_context = get_user_context_prompt(user_id)
    if patient_context:
        prompt += patient_context

    memory_context = get_conversation_memory_prompt(user_id)
    if memory_context:
        prompt += memory_context

    symptoms_info, relevant_medicines, medicine_names, medicine_safety = _get_symptoms_and_medicines(user_id, original_message)

    if symptoms_info:
        medicine_suggestions = get_contextual_medicine_suggestions(symptoms_info, relevant_medicines=relevant_medicines)
        if medicine_suggestions:
            prompt += f"\n\n{medicine_suggestions}"

    prompt += "\n\nCRITICAL INSTRUCTIONS: User has medical concerns. You MUST follow the EXACT structured format from the system prompt with these specific requirements:"
    prompt += "\n1. General Treatment - 5 bullet points"
    prompt += "\n2. Medical Treatment - 5 bullet points"
    prompt += "\n3. Precautions - 3 bullet points"
    prompt += "\n4. Reasons - 3 bullet points"
    prompt += "\n5. When to see doctor - 2 bullet points (when verified regional helpline numbers are present in chat memory above, include the relevant local consultation/emergency helpline numbers accurately)"
    prompt += "\n6. Acknowledgement and Conclusion - 1 section"
    prompt += "\nUse the EXACT section titles without any bracketed point counts (do NOT include '(5 points)', '(3 points)', or '(2 points)')."
    prompt += "\nUse bullet points with hyphens as shown in the example."
    prompt += f"\n\nIMPORTANT: Respond in the same language as the user's message: {original_message}"

    if symptoms_info:
        prompt += f"\n\nADDITIONAL INSTRUCTIONS: Based on the symptoms described ('{symptoms_info}'), when providing medical treatment recommendations in the 'Medical Treatment' section, provide 5 treatment points including relevant Indian medicines with specific dosage instructions (e.g., 'take three times a day', 'take twice daily'). Include the medicine name, manufacturer, key composition, dosage frequency, and duration when suggesting medicines. ALWAYS explain WHY each medicine is being suggested for specific symptoms. Always emphasize that these are suggestions and a doctor's consultation is necessary for proper diagnosis and prescription.\n\nEXAMPLE FORMAT:\nMedical Treatment:\n- Take [Medicine Name] by [Manufacturer] ([Composition]) - [Dosage Instructions] for [Duration] for [specific symptom relief] - [Explanation of why this medicine helps with these symptoms]\n- Take [Medicine Name] by [Manufacturer] ([Composition]) - [Dosage Instructions] for [Duration] for [specific symptom relief] - [Explanation of why this medicine helps with these symptoms]\n(Repeat for 5 points)"

    return prompt, medicine_names, medicine_safety


def _generate_conversation_title(seed_text):
    """Generate a concise 3-5 word clinical chat title via Gemini with clean fallback."""
    cleaned_seed = re.sub(r'\s+', ' ', str(seed_text or '')).strip()
    if not cleaned_seed:
        return "New Consultation"
    fallback = (cleaned_seed[:47] + "...") if len(cleaned_seed) > 50 else cleaned_seed
    if gemini_model is None:
        return fallback
    try:
        prompt = (
            "Create a very short, clear 3 to 5 word chat title summarizing this medical query. "
            "Output ONLY the title with no quotes, numbering, markdown, or trailing punctuation.\n\n"
            f"Query: {cleaned_seed[:300]}"
        )
        generate_content = getattr(gemini_model, 'generate_content')
        resp = generate_content(prompt)
        candidate = (resp.text if hasattr(resp, 'text') and resp.text else "").strip()
        candidate = re.sub(r'^["\'\-\*#\s]+|["\'\.\!\?\s]+$', '', candidate)
        if candidate and 2 <= len(candidate) <= 80:
            return candidate
    except Exception as exc:
        logger.warning(f"Title generation fallback used: {exc}")
    return fallback


def _hydrate_context_from_neon(clerk_user_id, conversation_id, context_key):
    """Load sliding-window messages, rolling summary, and patient profile from Neon after serverless cold starts."""
    if not (clerk_user_id and conversation_id and neon_db.is_db_configured()):
        return None
    try:
        db_ctx = neon_db.get_recent_messages_for_context(clerk_user_id, conversation_id, limit=24)
        if not db_ctx:
            return None
        if context_key not in chat_context:
            initialize_user_context(context_key)
        ctx = chat_context[context_key]
        if db_ctx.get("messages") and len(db_ctx["messages"]) > len(ctx["chat_history"]):
            ctx["chat_history"] = deque(
                [
                    {
                        "role": item["role"],
                        "message": str(item["content"])[:2500],
                    }
                    for item in db_ctx["messages"]
                ],
                maxlen=40,
            )
        if db_ctx.get("summary"):
            existing_sum = (ctx.get("memory_summary") or "").strip()
            if len(str(db_ctx["summary"]).strip()) > len(existing_sum):
                ctx["memory_summary"] = str(db_ctx["summary"]).strip()[:1600]
        if db_ctx.get("patient_profile"):
            ctx["last_consultation_profile"] = _merge_profile_dicts(
                db_ctx["patient_profile"],
                ctx.get("last_consultation_profile", {}),
            )
        return db_ctx
    except Exception as exc:
        logger.warning(f"Failed to hydrate context from Neon: {exc}")
        return None


def stream_medical_response(
    user_id,
    original_message,
    response_language,
    source_language,
    clerk_user_id=None,
    conversation_id=None,
    consultation_details=None,
    conversation_title=None,
):
    """Stream the medical response as NDJSON chunks with status updates and persistent thread memory."""
    prompt, medicine_names, medicine_safety = _build_medical_prompt(user_id, original_message)

    def generate():
        if medicine_names or medicine_safety:
            yield json.dumps({"event": "medicines", "medicines": medicine_names, "medicine_safety": medicine_safety}) + "\n"
        yield json.dumps({"event": "status", "label": "Thinking through your symptoms..."}) + "\n"
        yield json.dumps({"event": "status", "label": "Cross-checking allergies & chat memory..."}) + "\n"
        yield json.dumps({"event": "status", "label": "Brainstorming safe medicines & care plan..."}) + "\n"

        full_raw = ""
        try:
            if gemini_model is None:
                raise Exception("Gemini model not available")

            generate_content = getattr(gemini_model, 'generate_content')
            response_stream = generate_content(prompt, stream=True)
            for chunk in response_stream:
                chunk_text = getattr(chunk, 'text', '') or ''
                if chunk_text:
                    full_raw += chunk_text
                    # Clean markdown symbols lightly per chunk for smooth display
                    display_chunk = chunk_text.replace('*', '').replace('#', '')
                    yield json.dumps({"event": "chunk", "text": display_chunk}) + "\n"
        except Exception as e:
            logger.error(f"Error streaming content with Gemini: {str(e)}")
            error_response = "I'm currently experiencing technical difficulties. Please try again later."
            add_to_chat_history(user_id, "assistant", error_response)
            reset_user_context(user_id)
            yield json.dumps({"event": "error", "content": error_response}) + "\n"
            return

        cleaned_response = clean_response(full_raw)
        add_to_chat_history(user_id, "assistant", cleaned_response)
        reset_user_context(user_id)
        updated_summary = _update_rolling_memory_summary(
            user_id,
            clerk_user_id=clerk_user_id,
            conversation_id=conversation_id,
            force=True,
        )

        final_text = cleaned_response
        if response_language != 'en':
            yield json.dumps({"event": "status", "label": "Translating full response..."}) + "\n"
            final_text = translate_full_text(cleaned_response, response_language)

        saved_message_id = None
        if clerk_user_id and conversation_id and neon_db.is_db_configured():
            try:
                saved = neon_db.add_message(
                    clerk_user_id,
                    conversation_id,
                    "assistant",
                    final_text,
                    metadata={
                        "medicines": medicine_names,
                        "medicineSafety": medicine_safety,
                        "isMedicalConsultation": True,
                        "consultationSymptom": original_message,
                        "consultationDetails": consultation_details or {},
                        "currentLanguage": response_language,
                    },
                )
                if saved:
                    saved_message_id = saved["id"]
            except Exception as db_err:
                logger.error(f"Failed saving streamed assistant message to Neon: {db_err}")

        done_payload = {
            "event": "done",
            "content": final_text,
            "medicines": medicine_names,
            "medicine_safety": medicine_safety,
            "memory_summary": updated_summary,
            "patient_profile": chat_context.get(user_id, {}).get("last_consultation_profile", {}),
        }
        if saved_message_id:
            done_payload["message_id"] = saved_message_id
        if conversation_id:
            done_payload["conversation_id"] = conversation_id
        if conversation_title:
            done_payload["title"] = conversation_title

        yield json.dumps(done_payload) + "\n"

    return Response(stream_with_context(generate()), mimetype='application/x-ndjson')

# Create Flask app - updated to serve React frontend
app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = 50 * 1024 * 1024  # Increase to 50MB limit for larger requests

# Configure CORS without wildcard on authenticated endpoints.
# Same-origin Vercel deployments do not require cross-origin headers; set ALLOWED_ORIGINS if needed.
_raw_origins = (os.getenv("ALLOWED_ORIGINS") or "").strip()
_cors_origins = (
    [o.strip() for o in _raw_origins.split(",") if o.strip()]
    if _raw_origins
    else [
        "http://localhost:8080",
        "http://localhost:5173",
        "http://localhost:3000",
        "http://127.0.0.1:8080",
    ]
)
CORS(
    app,
    origins=_cors_origins,
    allow_headers=["Content-Type", "Authorization", "Accept"],
    methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    supports_credentials=False,
)

# Load system prompt
SYSTEM_PROMPT = load_system_prompt()

# Function to fetch data from local dataset files
def fetch_local_dataset_data():
    """
    Fetch medical data from local dataset files.
    """
    try:
        logger.info("Fetching medical data from local dataset files")
        
        # Load medical keywords
        with open('data/medical_keywords.json', 'r', encoding='utf-8') as f:
            keywords_data = json.load(f)
            # Flatten all keywords from all categories into a single list
            all_keywords = []
            for category, keywords in keywords_data['medical_keywords'].items():
                all_keywords.extend(keywords)
            medical_keywords = all_keywords
            
        # Load simple greetings
        with open('data/simple_greetings.json', 'r', encoding='utf-8') as f:
            greetings_data = json.load(f)
            simple_greetings = greetings_data['simple_greetings']
            
        # Load medical phrases
        with open('data/medical_phrases.json', 'r', encoding='utf-8') as f:
            phrases_data = json.load(f)
            medical_phrases = phrases_data['medical_phrases']
            
        # Load Indian medicines data
        with open('data/indian_medicines.json', 'r', encoding='utf-8') as f:
            indian_medicines = json.load(f)
            
        return {
            'medical_keywords': medical_keywords,
            'simple_greetings': simple_greetings,
            'medical_phrases': medical_phrases,
            'indian_medicines': indian_medicines
        }
    except Exception as e:
        logger.error(f"Error fetching local dataset data: {str(e)}")
        # Fallback to empty lists
        return {
            'medical_keywords': [],
            'simple_greetings': [],
            'medical_phrases': [],
            'indian_medicines': []
        }

# Load medical data (from local files)
medical_data = fetch_local_dataset_data()
MEDICAL_KEYWORDS = medical_data['medical_keywords']
SIMPLE_GREETINGS = medical_data['simple_greetings']
MEDICAL_PHRASES = medical_data['medical_phrases']
INDIAN_MEDICINES = medical_data['indian_medicines']

def is_medical_query(message):
    """Check if the message contains medical keywords"""
    message_lower = message.lower().strip()
    
    # Check for medical keywords
    if any(keyword in message_lower for keyword in MEDICAL_KEYWORDS):
        return True
    
    # Additional check for common medical phrases
    if any(phrase in message_lower for phrase in MEDICAL_PHRASES):
        return True
    
    # If we reach here, it's not a medical query
    return False

def is_simple_greeting(message):
    """Check if the message is a simple greeting"""
    message_lower = re.sub(r'[^\w\s]', '', message.lower()).strip()
    # Check for exact matches and simple greetings
    if message_lower in SIMPLE_GREETINGS:
        # Even if it's a greeting, check if it contains medical content
        has_medical_content = any(keyword in message_lower for keyword in MEDICAL_KEYWORDS) or \
                             any(phrase in message_lower for phrase in MEDICAL_PHRASES)
        # If it has medical content, it's not a simple greeting
        if has_medical_content:
            return False
        return True
    
    # Check if it's primarily a greeting (more than 50% greeting words)
    words = message_lower.split()
    if len(words) == 0:
        return False
    
    greeting_words = sum(1 for word in words if word in SIMPLE_GREETINGS)
    is_greeting_dominant = (greeting_words / len(words)) > 0.5
    
    # However, if the message contains medical keywords or phrases, it's not a simple greeting
    has_medical_content = any(keyword in message_lower for keyword in MEDICAL_KEYWORDS) or \
                         any(phrase in message_lower for phrase in MEDICAL_PHRASES)
    
    # It's a simple greeting only if it's greeting-dominant AND doesn't contain medical content
    return is_greeting_dominant and not has_medical_content

def clean_response(response_text):
    """Clean response for direct presentation"""
    # Remove extra whitespace but preserve paragraph breaks
    cleaned = re.sub(r'\n\s*\n', '\n\n', response_text).strip()
    # Remove all asterisks (bold, italic, bullet points)
    cleaned = re.sub(r'\*', '', cleaned)
    # Remove hash symbols
    cleaned = re.sub(r'#', '', cleaned)
    # Remove other common markdown formatting
    cleaned = re.sub(r'__([^_]+)__', r'\1', cleaned)  # Remove underline
    cleaned = re.sub(r'~~([^~]+)~~', r'\1', cleaned)  # Remove strikethrough
    # Convert markdown bullet points to plain hyphens
    cleaned = re.sub(r'^\s*\*\s', '- ', cleaned, flags=re.MULTILINE)
    # Convert numbered lists to bullet points
    cleaned = re.sub(r'^\s*\d+\.\s', '- ', cleaned, flags=re.MULTILINE)
    # Ensure proper spacing after bullet points
    cleaned = re.sub(r'-([^\s])', r'- \1', cleaned)
    # Remove extra spaces
    cleaned = re.sub(r' +', ' ', cleaned)
    # Remove leading and trailing spaces on each line
    cleaned = '\n'.join(line.strip() for line in cleaned.split('\n'))
    # Remove any remaining standalone formatting characters
    cleaned = re.sub(r'^\s*[*#]+\s*$', '', cleaned, flags=re.MULTILINE)
    # Remove bracketed point counts like (5 points), (3 points), (2 points), (5 अंक), (5 गुण)
    cleaned = re.sub(r'\(\s*\d+\s*(?:points?|अंक|गुण)\s*\)', '', cleaned, flags=re.IGNORECASE)
    # Ensure complete sentences in bullet points
    cleaned = re.sub(r'-\s*\n', '- ', cleaned)
    return cleaned


@app.route('/')
def home():
    # Serve the React frontend index.html
    return send_from_directory('frontend/dist', 'index.html')

@app.route('/conversations', methods=['GET'])
@require_auth
def list_user_conversations():
    if not neon_db.is_db_configured():
        return jsonify({"error": "Database is not configured"}), 503
    try:
        clerk_user_id = g.auth_user["user_id"]
        search = request.args.get("q", "").strip()
        limit = request.args.get("limit", 50, type=int)
        conversations = neon_db.list_conversations(clerk_user_id, search=search, limit=limit)
        return jsonify({"conversations": conversations})
    except Exception as exc:
        logger.error(f"Error listing conversations: {exc}")
        return jsonify({"error": "Failed to load conversations"}), 500


@app.route('/conversations', methods=['POST'])
@require_auth
def create_user_conversation():
    if not neon_db.is_db_configured():
        return jsonify({"error": "Database is not configured"}), 503
    try:
        clerk_user_id = g.auth_user["user_id"]
        data = request.get_json(silent=True) or {}
        title = str(data.get("title") or "New Consultation").strip()[:120]
        patient_profile = data.get("patient_profile") if isinstance(data.get("patient_profile"), dict) else {}
        initial_messages = data.get("initial_messages") if isinstance(data.get("initial_messages"), list) else []
        conversation = neon_db.create_conversation(
            clerk_user_id,
            title=title,
            patient_profile=patient_profile,
        )
        # Optional seed messages when spinning off an unrelated topic into its own clean chat thread
        for item in initial_messages[:10]:
            if isinstance(item, dict) and item.get("role") in ("user", "assistant") and item.get("content"):
                neon_db.add_message(
                    clerk_user_id,
                    conversation["id"],
                    item["role"],
                    str(item["content"]),
                    metadata=item.get("metadata") if isinstance(item.get("metadata"), dict) else {},
                )
        return jsonify({"conversation": conversation}), 201
    except Exception as exc:
        logger.error(f"Error creating conversation: {exc}")
        return jsonify({"error": "Failed to create conversation"}), 500


@app.route('/conversations/<conversation_id>', methods=['GET'])
@require_auth
def get_user_conversation(conversation_id):
    if not neon_db.is_db_configured():
        return jsonify({"error": "Database is not configured"}), 503
    try:
        clerk_user_id = g.auth_user["user_id"]
        if not neon_db.validate_uuid(conversation_id):
            return jsonify({"error": "Invalid conversation ID"}), 400
        conversation = neon_db.get_conversation_with_messages(clerk_user_id, conversation_id)
        if not conversation:
            return jsonify({"error": "Conversation not found"}), 404
        return jsonify({"conversation": conversation})
    except Exception as exc:
        logger.error(f"Error fetching conversation: {exc}")
        return jsonify({"error": "Failed to fetch conversation"}), 500


@app.route('/conversations/<conversation_id>', methods=['PATCH'])
@require_auth
def update_user_conversation(conversation_id):
    if not neon_db.is_db_configured():
        return jsonify({"error": "Database is not configured"}), 503
    try:
        clerk_user_id = g.auth_user["user_id"]
        if not neon_db.validate_uuid(conversation_id):
            return jsonify({"error": "Invalid conversation ID"}), 400
        data = request.get_json(silent=True) or {}
        title = data.get("title") if "title" in data else None
        is_pinned = data.get("is_pinned") if "is_pinned" in data else None
        patient_profile = data.get("patient_profile") if isinstance(data.get("patient_profile"), dict) else None
        updated = neon_db.update_conversation(
            clerk_user_id,
            conversation_id,
            title=title,
            is_pinned=is_pinned,
            patient_profile=patient_profile,
        )
        if not updated:
            return jsonify({"error": "Conversation not found"}), 404
        return jsonify({"conversation": updated})
    except Exception as exc:
        logger.error(f"Error updating conversation: {exc}")
        return jsonify({"error": "Failed to update conversation"}), 500


@app.route('/conversations/<conversation_id>', methods=['DELETE'])
@require_auth
def delete_user_conversation(conversation_id):
    if not neon_db.is_db_configured():
        return jsonify({"error": "Database is not configured"}), 503
    try:
        clerk_user_id = g.auth_user["user_id"]
        if not neon_db.validate_uuid(conversation_id):
            return jsonify({"error": "Invalid conversation ID"}), 400
        deleted = neon_db.delete_conversation(clerk_user_id, conversation_id)
        if not deleted:
            return jsonify({"error": "Conversation not found"}), 404
        return jsonify({"success": True})
    except Exception as exc:
        logger.error(f"Error deleting conversation: {exc}")
        return jsonify({"error": "Failed to delete conversation"}), 500


@app.route('/conversations/<conversation_id>/messages/<message_id>', methods=['PATCH'])
@require_auth
def patch_conversation_message(conversation_id, message_id):
    """Persist client-side message metadata updates (e.g. cached translations or submitted form state)."""
    if not neon_db.is_db_configured():
        return jsonify({"error": "Database is not configured"}), 503
    try:
        clerk_user_id = g.auth_user["user_id"]
        if not neon_db.validate_uuid(conversation_id) or not neon_db.validate_uuid(message_id):
            return jsonify({"error": "Invalid identifier"}), 400
        data = request.get_json(silent=True) or {}
        metadata_patch = data.get("metadata")
        if not isinstance(metadata_patch, dict):
            return jsonify({"error": "metadata object is required"}), 400
        allowed_keys = {"translatedContent", "currentLanguage", "formRequest"}
        sanitized_patch = {k: v for k, v in metadata_patch.items() if k in allowed_keys}
        if not sanitized_patch:
            return jsonify({"error": "No valid metadata fields provided"}), 400
        updated = neon_db.update_message_metadata(
            clerk_user_id, conversation_id, message_id, sanitized_patch
        )
        if not updated:
            return jsonify({"error": "Message not found"}), 404
        return jsonify({"message": updated})
    except Exception as exc:
        logger.error(f"Error updating message metadata: {exc}")
        return jsonify({"error": "Failed to update message"}), 500


@app.route('/chat', methods=['POST'])
def chat():
    try:
        # Get user message and language from request
        data = request.get_json(silent=True) or {}
        user_message = data.get('message', '')
        target_language = data.get('language', 'en')
        translate_to = data.get('translate_to', 'en')
        source_language = data.get('source_language', 'en')
        user_id = data.get('user_id', 'default_user')
        structured = bool(data.get('structured', False))
        stream = bool(data.get('stream', False))
        form_data = data.get('form_data', None)
        form_message_id = data.get('form_message_id', None)
        client_history = data.get('chat_history', None)
        client_profile = data.get('patient_profile', None)
        client_summary = data.get('memory_summary', None)
        region_context = data.get('region_context', None)
        raw_conversation_id = data.get('conversation_id', None)

        # Optional Clerk authentication for Neon-backed persistent multi-chat threads
        auth_user = get_authenticated_user()
        clerk_user_id = auth_user["user_id"] if auth_user else None
        conversation_id = None
        conversation_title = None
        persist_enabled = bool(clerk_user_id and neon_db.is_db_configured())

        if persist_enabled:
            if raw_conversation_id:
                valid_conv = neon_db.validate_uuid(str(raw_conversation_id))
                if not valid_conv:
                    return jsonify({"error": "Invalid conversation_id"}), 400
                db_ctx = _hydrate_context_from_neon(
                    clerk_user_id, valid_conv, f"{clerk_user_id}:{valid_conv}"
                )
                if db_ctx is None:
                    return jsonify({"error": "Conversation not found"}), 404
                conversation_id = valid_conv
                conversation_title = db_ctx.get("title")
            else:
                seed_for_title = str(data.get('original_symptom') or user_message or '').strip()
                conversation_title = _generate_conversation_title(seed_for_title) if seed_for_title else "New Consultation"
                created = neon_db.create_conversation(
                    clerk_user_id,
                    title=conversation_title,
                    patient_profile=client_profile if isinstance(client_profile, dict) else {},
                )
                conversation_id = created["id"]
                conversation_title = created["title"]
            # Scope in-memory context key by verified Clerk user + conversation ID
            user_id = f"{clerk_user_id}:{conversation_id}"

        sync_client_memory(
            user_id,
            client_history=client_history,
            client_profile=client_profile,
            client_summary=client_summary,
            region_context=region_context,
        )

        # Log the translation parameters for debugging
        logger.info(f"Received translation parameters - target_language: {target_language}, translate_to: {translate_to}, source_language: {source_language}, structured: {structured}")

        # For dynamic translation, we want to translate the AI response to the selected language
        response_language = translate_to

        if not user_message and not form_data:
            return jsonify({"error": "Message is required"}), 400

        def _save_assistant_reply(content, metadata=None):
            if not (persist_enabled and conversation_id):
                return None
            try:
                saved = neon_db.add_message(
                    clerk_user_id,
                    conversation_id,
                    "assistant",
                    content,
                    metadata=metadata or {},
                )
                return saved["id"] if saved else None
            except Exception as db_err:
                logger.error(f"Failed saving assistant reply to Neon: {db_err}")
                return None

        def _attach_persistence_meta(payload, assistant_msg_id=None, user_msg_id=None, memory_summary=None):
            if conversation_id:
                payload["conversation_id"] = conversation_id
            if conversation_title:
                payload["title"] = conversation_title
            if assistant_msg_id:
                payload["message_id"] = assistant_msg_id
            if user_msg_id:
                payload["user_message_id"] = user_msg_id
            summary_val = memory_summary if memory_summary is not None else chat_context.get(user_id, {}).get("memory_summary", "")
            if summary_val:
                payload["memory_summary"] = summary_val
            profile_val = chat_context.get(user_id, {}).get("last_consultation_profile", {})
            if profile_val:
                payload["patient_profile"] = profile_val
            return payload

        # Handle structured interactive form submission
        if structured and isinstance(form_data, dict):
            if user_id not in chat_context:
                initialize_user_context(user_id)

            # Populate all variables from the submitted form
            for var in REQUIRED_VARIABLES:
                val = form_data.get(var, "")
                if isinstance(val, list):
                    val = ", ".join(str(v) for v in val if v)
                val_str = str(val).strip() if val is not None else ""
                if not val_str and var in ["recent_medical_history", "allergies", "chronic_diseases", "symptom_specifications", "more_details"]:
                    val_str = "None reported"
                if val_str:
                    chat_context[user_id]["collected_variables"][var] = val_str

            chat_context[user_id]["last_consultation_profile"] = _merge_profile_dicts(
                chat_context[user_id].get("last_consultation_profile", {}),
                chat_context[user_id]["collected_variables"],
            )
            chat_context[user_id]["variables_collected"] = True

            original_symptom = data.get('original_symptom', '') or user_message
            if original_symptom:
                add_to_chat_history(user_id, "user", original_symptom)

            if persist_enabled and conversation_id:
                try:
                    neon_db.update_conversation(
                        clerk_user_id,
                        conversation_id,
                        patient_profile=chat_context[user_id]["last_consultation_profile"],
                    )
                    if form_message_id and neon_db.validate_uuid(str(form_message_id)):
                        neon_db.update_message_metadata(
                            clerk_user_id,
                            conversation_id,
                            str(form_message_id),
                            {
                                "formRequest": {
                                    "originalSymptom": original_symptom,
                                    "isSubmitted": True,
                                    "submittedValues": form_data,
                                }
                            },
                        )
                except Exception as db_err:
                    logger.warning(f"Failed updating patient profile in Neon: {db_err}")

            if stream:
                return stream_medical_response(
                    user_id,
                    original_symptom,
                    response_language,
                    source_language,
                    clerk_user_id=clerk_user_id if persist_enabled else None,
                    conversation_id=conversation_id,
                    consultation_details=form_data,
                    conversation_title=conversation_title,
                )

            _, _, medicine_names, medicine_safety = _get_symptoms_and_medicines(user_id, original_symptom)
            medical_resp = provide_medical_response(user_id, original_symptom, response_language, source_language)
            response_text = medical_resp.get_data(as_text=True)
            updated_summary = _update_rolling_memory_summary(
                user_id,
                clerk_user_id=clerk_user_id if persist_enabled else None,
                conversation_id=conversation_id,
                force=True,
            )
            assistant_msg_id = _save_assistant_reply(
                response_text,
                metadata={
                    "medicines": medicine_names,
                    "medicineSafety": medicine_safety,
                    "isMedicalConsultation": True,
                    "consultationSymptom": original_symptom,
                    "consultationDetails": form_data,
                    "currentLanguage": response_language,
                },
            )
            return jsonify(_attach_persistence_meta({
                "type": "medical_response",
                "content": response_text,
                "medicines": medicine_names,
                "medicine_safety": medicine_safety,
            }, assistant_msg_id=assistant_msg_id, memory_summary=updated_summary))

        # Store the original message for AI processing
        original_message = user_message

        # Persist user message to Neon & update title if still default
        saved_user_msg_id = None
        if persist_enabled and conversation_id:
            try:
                saved_u = neon_db.add_message(
                    clerk_user_id,
                    conversation_id,
                    "user",
                    original_message,
                )
                saved_user_msg_id = saved_u["id"] if saved_u else None
                if conversation_title in (None, "", "New Consultation") and original_message.strip():
                    new_title = _generate_conversation_title(original_message)
                    updated_conv = neon_db.update_conversation(
                        clerk_user_id, conversation_id, title=new_title
                    )
                    if updated_conv:
                        conversation_title = updated_conv["title"]
            except Exception as db_err:
                logger.error(f"Failed saving user message to Neon: {db_err}")

        # Add user message to chat history
        add_to_chat_history(user_id, "user", user_message)

        # Preprocess the message to English for better medical query detection
        processed_message = user_message
        if source_language != 'en':
            try:
                processed_message = translate_text(user_message, 'en')
                logger.info(f"Preprocessed message from {source_language} to English: '{user_message}' -> '{processed_message}'")
            except Exception as preprocess_error:
                logger.error(f"Preprocessing error: {str(preprocess_error)}")
                processed_message = user_message

        # Check if this is a simple greeting
        if is_simple_greeting(processed_message):
            greeting_response = "Hello! I'm Dr. Vaani, your caring AI health assistant. I'm here to help you with any health concerns with a gentle, nurturing approach. What would you like to discuss today? 😊"
            add_to_chat_history(user_id, "assistant", greeting_response)
            if response_language != 'en':
                greeting_response = translate_text(greeting_response, response_language)
                logger.info(f"Translated greeting to {response_language}: {greeting_response}")
            assistant_msg_id = _save_assistant_reply(
                greeting_response,
                metadata={"currentLanguage": response_language},
            )
            if structured:
                return jsonify(_attach_persistence_meta(
                    {"type": "text", "content": greeting_response},
                    assistant_msg_id=assistant_msg_id,
                    user_msg_id=saved_user_msg_id,
                ))
            return Response(greeting_response, mimetype='text/plain')

        # Check topic continuity vs. unrelated side-question to avoid cluttering an active medical thread
        topic_relation = _classify_topic_relation(user_id, processed_message)

        if topic_relation.get("is_unrelated"):
            # Keep the main thread's rolling clinical memory spotless by popping the unrelated user turn from active memory
            try:
                if user_id in chat_context and chat_context[user_id]["chat_history"]:
                    chat_context[user_id]["chat_history"].pop()
            except Exception:
                pass

            # Still respect core patient safety demographics (age, gender, allergies, chronic conditions) if medical,
            # WITHOUT mixing in unrelated symptoms/wounds/medicines from the earlier topic.
            core_profile = chat_context.get(user_id, {}).get("last_consultation_profile") or {}
            safe_demographics = {
                k: v for k, v in core_profile.items()
                if k in ("age", "gender", "allergies", "chronic_diseases") and v
            }
            demo_text = (
                "Patient Core Profile (use ONLY for safety checks if relevant): "
                + ", ".join(f"{k.replace('_', ' ').title()}: {v}" for k, v in safe_demographics.items())
                if safe_demographics else ""
            )
            region_block = _format_region_helplines_prompt(chat_context.get(user_id, {}).get("region_context"))

            unrelated_medicines = []
            unrelated_safety = []
            if is_medical_query(processed_message):
                _, _, unrelated_medicines, unrelated_safety = _get_symptoms_and_medicines(user_id, processed_message)

            if gemini_model is not None:
                try:
                    isolated_prompt = (
                        "You are Dr. Vaani, a caring AI medical assistant.\n"
                        f"The user asked a NEW, SEPARATE topic (\"{topic_relation.get('new_topic') or 'New Question'}\") inside an existing chat about \"{topic_relation.get('previous_topic') or 'another health issue'}\".\n"
                        "CRITICAL RULES TO AVOID CLUTTER:\n"
                        "- Answer this new question clearly, helpfully, and concisely on its own.\n"
                        "- Do NOT mix in medicines, wounds, or symptoms from the unrelated previous topic.\n"
                        "- Plain text only (no markdown asterisks or hashes). Respond in the same language as the user.\n"
                        f"{demo_text}\n"
                        f"{region_block}\n\n"
                        f"User's separate question: {original_message}"
                    )
                    generate_content = getattr(gemini_model, 'generate_content')
                    resp = generate_content(isolated_prompt)
                    isolated_reply = clean_response(resp.text if hasattr(resp, 'text') else str(resp))
                except Exception as iso_err:
                    logger.warning(f"Isolated unrelated-topic reply failed: {iso_err}")
                    isolated_reply = "I can help with this separate topic! Let me know if you'd like to move it into its own clean chat so we don't mix it with your earlier case."
            else:
                isolated_reply = "This looks like a separate topic from your earlier consultation. You can also move it to a new chat to keep both threads organized."

            if response_language != 'en':
                isolated_reply = translate_full_text(isolated_reply, response_language)

            assistant_msg_id = _save_assistant_reply(
                isolated_reply,
                metadata={
                    "currentLanguage": response_language,
                    "topicShift": topic_relation,
                    **({"medicines": unrelated_medicines} if unrelated_medicines else {}),
                    **({"medicineSafety": unrelated_safety} if unrelated_safety else {}),
                },
            )
            if structured:
                return jsonify(_attach_persistence_meta(
                    {
                        "type": "text",
                        "content": isolated_reply,
                        "topic_shift": topic_relation,
                        **({"medicines": unrelated_medicines} if unrelated_medicines else {}),
                        **({"medicine_safety": unrelated_safety} if unrelated_safety else {}),
                    },
                    assistant_msg_id=assistant_msg_id,
                    user_msg_id=saved_user_msg_id,
                ))
            return Response(isolated_reply, mimetype='text/plain')

        # Record the active topic if not yet set
        if user_id in chat_context and not chat_context[user_id].get("active_topic") and is_medical_query(processed_message):
            chat_context[user_id]["active_topic"] = _generate_conversation_title(processed_message)

        # Production-grade chat continuity: if this thread already has established memory/profile
        # and the user is asking a follow-up (even with medical keywords), answer directly using full memory
        # instead of goldfishing or re-triggering the intake form.
        is_memory_followup = _should_answer_as_memory_followup(user_id, processed_message)

        # Check if this is a fresh medical query needing intake/structured consultation
        if is_medical_query(processed_message) and not is_memory_followup:
            if user_id not in chat_context:
                initialize_user_context(user_id)

            # Carry forward known age/gender/allergies/chronic conditions unless user explicitly asks about another person
            if not _is_different_patient_query(processed_message):
                _prefill_variables_from_thread_profile(user_id)

            extracted_variables = extract_variables_with_gemini(user_id, processed_message)
            if extracted_variables:
                for variable, value in extracted_variables.items():
                    collect_variable(user_id, variable, value)

            collected = chat_context[user_id]["collected_variables"]
            required_vars = ["age", "gender", "symptoms_duration"]
            missing_required = [var for var in required_vars if var not in collected or not collected[var]]
            all_required_collected = len(missing_required) == 0

            # For structured UI requests, return an interactive form when required details are missing
            if structured and not all_required_collected:
                prompt_text = "To give you accurate medical guidance, please select or confirm your details below:"
                if response_language != 'en':
                    prompt_text = translate_text(prompt_text, response_language)
                assistant_msg_id = _save_assistant_reply(
                    prompt_text,
                    metadata={
                        "currentLanguage": response_language,
                        "formRequest": {
                            "originalSymptom": original_message,
                            "extractedVariables": collected,
                            "isSubmitted": False,
                        },
                    },
                )
                return jsonify(_attach_persistence_meta({
                    "type": "form_request",
                    "content": prompt_text,
                    "extracted_variables": collected,
                    "missing_required": missing_required,
                    "original_symptom": original_message,
                }, assistant_msg_id=assistant_msg_id, user_msg_id=saved_user_msg_id))

            next_variable = get_next_uncollected_variable(user_id)
            if next_variable:
                if all_required_collected:
                    if stream:
                        return stream_medical_response(
                            user_id,
                            original_message,
                            response_language,
                            source_language,
                            clerk_user_id=clerk_user_id if persist_enabled else None,
                            conversation_id=conversation_id,
                            consultation_details=collected,
                            conversation_title=conversation_title,
                        )
                    _, _, medicine_names, medicine_safety = _get_symptoms_and_medicines(user_id, original_message)
                    medical_resp = provide_medical_response(user_id, original_message, response_language, source_language)
                    response_text = medical_resp.get_data(as_text=True)
                    updated_summary = _update_rolling_memory_summary(
                        user_id,
                        clerk_user_id=clerk_user_id if persist_enabled else None,
                        conversation_id=conversation_id,
                        force=True,
                    )
                    assistant_msg_id = _save_assistant_reply(
                        response_text,
                        metadata={
                            "medicines": medicine_names,
                            "medicineSafety": medicine_safety,
                            "isMedicalConsultation": True,
                            "consultationSymptom": original_message,
                            "consultationDetails": collected,
                            "currentLanguage": response_language,
                        },
                    )
                    if structured:
                        return jsonify(_attach_persistence_meta({
                            "type": "medical_response",
                            "content": response_text,
                            "medicines": medicine_names,
                            "medicine_safety": medicine_safety,
                        }, assistant_msg_id=assistant_msg_id, user_msg_id=saved_user_msg_id, memory_summary=updated_summary))
                    return medical_resp
                else:
                    smart_response = generate_contextual_response_with_gemini(user_id, processed_message, extracted_variables)
                    reply_text = smart_response or generate_variable_question_with_gemini(user_id, next_variable, processed_message)
                    add_to_chat_history(user_id, "assistant", reply_text)
                    if response_language != 'en':
                        reply_text = translate_text(reply_text, response_language)
                    _save_assistant_reply(reply_text, metadata={"currentLanguage": response_language})
                    return Response(reply_text, mimetype='text/plain')
            else:
                if stream:
                    return stream_medical_response(
                        user_id,
                        original_message,
                        response_language,
                        source_language,
                        clerk_user_id=clerk_user_id if persist_enabled else None,
                        conversation_id=conversation_id,
                        consultation_details=collected,
                        conversation_title=conversation_title,
                    )
                _, _, medicine_names, medicine_safety = _get_symptoms_and_medicines(user_id, original_message)
                medical_resp = provide_medical_response(user_id, original_message, response_language, source_language)
                response_text = medical_resp.get_data(as_text=True)
                updated_summary = _update_rolling_memory_summary(
                    user_id,
                    clerk_user_id=clerk_user_id if persist_enabled else None,
                    conversation_id=conversation_id,
                    force=True,
                )
                assistant_msg_id = _save_assistant_reply(
                    response_text,
                    metadata={
                        "medicines": medicine_names,
                        "medicineSafety": medicine_safety,
                        "isMedicalConsultation": True,
                        "consultationSymptom": original_message,
                        "consultationDetails": collected,
                        "currentLanguage": response_language,
                    },
                )
                if structured:
                    return jsonify(_attach_persistence_meta({
                        "type": "medical_response",
                        "content": response_text,
                        "medicines": medicine_names,
                        "medicine_safety": medicine_safety,
                    }, assistant_msg_id=assistant_msg_id, user_msg_id=saved_user_msg_id, memory_summary=updated_summary))
                return medical_resp
        else:
            # Memory-aware conversational follow-up or general medical question
            # Silently extract any newly mentioned patient facts (e.g. "I am allergic to sulfa", "I'm 29") and persist them
            try:
                newly_extracted = extract_variables_with_gemini(user_id, processed_message)
                if newly_extracted:
                    chat_context[user_id]["last_consultation_profile"] = _merge_profile_dicts(
                        chat_context[user_id].get("last_consultation_profile", {}),
                        newly_extracted,
                    )
            except Exception:
                pass

            followup_medicines = []
            followup_safety = []
            if is_medical_query(processed_message):
                _, _, followup_medicines, followup_safety = _get_symptoms_and_medicines(user_id, processed_message)

            if gemini_model is not None:
                try:
                    memory_ctx = get_conversation_memory_prompt(user_id)
                    related_link_note = ""
                    if topic_relation.get("relation") == "related_new_symptom":
                        related_link_note = (
                            f"\nNOTE: The patient reported a new symptom ({topic_relation.get('new_topic') or 'new symptom'}) "
                            f"that may be clinically connected to their ongoing {topic_relation.get('previous_topic') or 'condition'} "
                            f"({topic_relation.get('reason') or ''}). Explicitly explain how they may relate and what to watch for.\n"
                        )
                    followup_prompt = (
                        "You are Dr. Vaani, a caring, highly attentive AI medical doctor. "
                        "Answer the patient's message directly and naturally using ALL facts from their chat memory below "
                        "(earlier symptoms, age, gender, allergies, chronic conditions, visual wound/burn assessments, scanned medicine strips, and prior advice). "
                        "NEVER ask again for details already established in this chat. "
                        "If recommending urgent care, emergencies, or doctor consultation, include the relevant verified regional helpline numbers from the region context below when available. "
                        "Keep your response clear, well-structured, plain text (no markdown asterisks or hashes), and medically safe. "
                        f"Respond in the same language as the user's message.\n"
                        f"{related_link_note}"
                        f"{memory_ctx}\n\n"
                        f"Patient's latest message: {original_message}"
                    )
                    generate_content = getattr(gemini_model, 'generate_content')
                    resp = generate_content(followup_prompt)
                    followup_reply = clean_response(resp.text if hasattr(resp, 'text') else str(resp))
                except Exception as followup_err:
                    logger.warning(f"Follow-up Gemini error: {followup_err}")
                    followup_reply = "I'm here to help with your health concerns. Could you share a bit more detail so I can guide you safely?"
            else:
                followup_reply = "I'm here to help with medical concerns. If you have any health-related questions, feel free to ask!"

            add_to_chat_history(user_id, "assistant", followup_reply)
            updated_summary = _update_rolling_memory_summary(
                user_id,
                clerk_user_id=clerk_user_id if persist_enabled else None,
                conversation_id=conversation_id,
                force=False,
            )
            if response_language != 'en':
                followup_reply = translate_full_text(followup_reply, response_language)
            related_meta = (
                {"topicShift": topic_relation}
                if topic_relation.get("relation") == "related_new_symptom"
                else {}
            )
            assistant_msg_id = _save_assistant_reply(
                followup_reply,
                metadata={
                    "currentLanguage": response_language,
                    **related_meta,
                    **({"medicines": followup_medicines} if followup_medicines else {}),
                    **({"medicineSafety": followup_safety} if followup_safety else {}),
                },
            )
            if structured:
                return jsonify(_attach_persistence_meta(
                    {
                        "type": "text",
                        "content": followup_reply,
                        **({"topic_shift": topic_relation} if topic_relation.get("relation") == "related_new_symptom" else {}),
                        **({"medicines": followup_medicines} if followup_medicines else {}),
                        **({"medicine_safety": followup_safety} if followup_safety else {}),
                    },
                    assistant_msg_id=assistant_msg_id,
                    user_msg_id=saved_user_msg_id,
                    memory_summary=updated_summary,
                ))
            return Response(followup_reply, mimetype='text/plain')

    except Exception as e:
        logger.error(f"Error in chat endpoint: {str(e)}")
        return jsonify({"error": f"Chat service error: {str(e)}"}), 500


def _normalize_salt_name(salt_str):
    """Normalize an active salt string by removing dosage parentheses, salt-form suffixes, and punctuation."""
    cleaned = re.sub(r'\(.*?\)', '', str(salt_str or '')).lower()
    cleaned = re.sub(r'\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|gm|ml|iu|%|w/v|w/w)\b', '', cleaned)
    cleaned = re.sub(r'\b(?:ip|bp|usp|eq\.?\s*to|anhydrous|sodium|potassium|hydrochloride|hcl|maleate|fumarate|tartrate|mesylate|calcium|trihydrate|dihydrate|monohydrate|sulphate|sulfate|citrate|phosphate|acetate)\b', '', cleaned)
    cleaned = re.sub(r'[^a-z0-9\s]', ' ', cleaned)
    cleaned = re.sub(r'\s+', ' ', cleaned).strip()
    # Harmonize common spelling variants (Amoxycillin <-> Amoxicillin, Paracetamol <-> Acetaminophen)
    aliases = {
        "amoxycillin": "amoxicillin",
        "acetaminophen": "paracetamol",
        "clavulanate": "clavulanic acid",
        "potassium clavulanate": "clavulanic acid",
        "salbutamol": "albuterol",
        "furosemide": "frusemide",
    }
    return aliases.get(cleaned, cleaned)


def _extract_salt_tokens_and_strengths(compositions):
    """Extract normalized active salt set and numeric strength tokens (e.g. '650mg', '500mg')."""
    salts = []
    strengths = []
    for comp in (compositions or []):
        raw = str(comp or '')
        for m in re.findall(r'\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|gm|ml|iu|%)\b', raw.lower()):
            strengths.append(re.sub(r'\s+', '', m))
        # Split multi-salt strings on +, /, &, or comma
        for part in re.split(r'[+/&,]', raw):
            norm = _normalize_salt_name(part)
            if len(norm) >= 3 and norm not in salts:
                salts.append(norm)
    return salts, strengths


def _find_generic_equivalents(
    compositions,
    brand_name="",
    printed_price=None,
    allergies="",
    chronic_diseases="",
    market_alternatives=None,
    max_results=6,
):
    """Find strictly exact same-salt cheaper generic / Jan Aushadhi equivalents from INDIAN_MEDICINES + real market references."""
    target_salts, target_strengths = _extract_salt_tokens_and_strengths(compositions)

    # If user typed a brand name only, look up its exact salt composition in INDIAN_MEDICINES
    if not target_salts and brand_name and INDIAN_MEDICINES:
        brand_lower = brand_name.strip().lower()
        for med in INDIAN_MEDICINES:
            if brand_lower in (med.get("name") or "").lower():
                raw_comps = [med.get("short_composition1") or "", med.get("short_composition2") or ""]
                target_salts, target_strengths = _extract_salt_tokens_and_strengths(raw_comps)
                if printed_price is None and med.get("price(₹)"):
                    try:
                        printed_price = float(med["price(₹)"])
                    except (TypeError, ValueError):
                        pass
                break

    catalog_matches = []
    if target_salts and INDIAN_MEDICINES:
        target_set = set(target_salts)
        for med in INDIAN_MEDICINES:
            if str(med.get("Is_discontinued", "FALSE")).upper() == "TRUE":
                continue
            med_comps = [med.get("short_composition1") or "", med.get("short_composition2") or ""]
            med_salts, med_strengths = _extract_salt_tokens_and_strengths(med_comps)
            if not med_salts:
                continue
            med_set = set(med_salts)

            # STRICT same-salt match: EVERY target salt must match AND no extra unrelated active salts!
            if len(med_set) != len(target_set):
                continue
            all_match = all(
                any(ts == ms or ts in ms or ms in ts for ms in med_set)
                for ts in target_set
            )
            if not all_match:
                continue

            try:
                price = float(med.get("price(₹)") or 0)
            except (TypeError, ValueError):
                price = 0
            if price <= 0:
                continue

            # Boost exact strength match (e.g., 650mg == 650mg)
            strength_match = 0
            if target_strengths and med_strengths:
                strength_match = sum(1 for st in target_strengths if st in med_strengths)
            catalog_matches.append((med, strength_match, price))

    # Sort: exact strength matches first, then lowest price
    catalog_matches.sort(key=lambda x: (-x[1], x[2]))

    # Determine reference MRP for honest ₹ and % savings calculation
    ref_price = printed_price
    if ref_price is None and catalog_matches:
        # Try to find scanned brand's own price first, else use 80th percentile / max among top matching brands
        brand_lower = (brand_name or "").strip().lower()
        if brand_lower:
            for m_med, _, m_price in catalog_matches:
                if brand_lower in (m_med.get("name") or "").lower():
                    ref_price = m_price
                    break
        if ref_price is None:
            ref_price = max(m[2] for m in catalog_matches[:30])

    # Filter out the exact same brand name so we actually show alternatives
    brand_lower = (brand_name or "").strip().lower()
    filtered_catalog = [
        m for m in catalog_matches
        if not brand_lower or brand_lower not in (m[0].get("name") or "").lower()
    ]
    if not filtered_catalog:
        filtered_catalog = catalog_matches

    top_meds = [m[0] for m in filtered_catalog[:max_results]]
    safety_list = check_medicine_conflicts(top_meds, allergies, chronic_diseases)

    equivalents = []
    seen_names = set()
    for med, safety in zip(top_meds, safety_list):
        name = (med.get("name") or "").strip()
        if not name or name.lower() in seen_names:
            continue
        seen_names.add(name.lower())
        try:
            price = float(med.get("price(₹)") or 0)
        except (TypeError, ValueError):
            price = 0
        # Skip alternatives that are noticeably more expensive than the scanned strip
        if ref_price and price > ref_price * 1.15 and len(equivalents) >= 2:
            continue
        savings_rs = round(max(0.0, (ref_price or 0) - price), 2) if ref_price else 0.0
        savings_pct = round((savings_rs / ref_price) * 100) if ref_price and ref_price > 0 and savings_rs > 0 else 0
        equivalents.append({
            "name": name,
            "manufacturer": med.get("manufacturer_name", ""),
            "pack_size": med.get("pack_size_label", ""),
            "composition": safety["composition"],
            "price": price,
            "savings_rs": savings_rs,
            "savings_pct": savings_pct,
            "source": "Verified Catalog",
            "is_jan_aushadhi": "jan aushadhi" in name.lower() or "pmbjp" in (med.get("manufacturer_name") or "").lower(),
            "safety": safety,
        })

    # Merge real in-market generic / Jan Aushadhi alternatives from Gemini clinical reference
    # (especially valuable for Jan Aushadhi PMBJP SKUs and newer formulations not in static JSON)
    if isinstance(market_alternatives, list) and market_alternatives:
        for alt in market_alternatives:
            if not isinstance(alt, dict):
                continue
            alt_name = str(alt.get("name") or "").strip()
            if not alt_name or alt_name.lower() in seen_names:
                continue
            if brand_lower and brand_lower == alt_name.lower():
                continue
            try:
                alt_price = float(alt.get("estimated_price_inr") or alt.get("price") or 0)
            except (TypeError, ValueError):
                alt_price = 0
            if alt_price <= 0:
                continue

            alt_comp = str(alt.get("composition") or " + ".join(compositions or [])).strip()
            alt_mfr = str(alt.get("manufacturer") or "").strip()
            alt_pack = str(alt.get("pack_size") or "").strip()
            is_ja = bool(alt.get("is_jan_aushadhi")) or "jan aushadhi" in alt_name.lower() or "pmbjp" in alt_mfr.lower()

            alt_safety_list = check_medicine_conflicts(
                [{
                    "name": alt_name,
                    "short_composition1": alt_comp,
                    "short_composition2": "",
                    "manufacturer_name": alt_mfr,
                    "price(₹)": alt_price,
                }],
                allergies,
                chronic_diseases,
            )
            alt_safety = alt_safety_list[0] if alt_safety_list else {
                "name": alt_name,
                "composition": alt_comp,
                "status": "safe",
                "badge": "Same Active Salt",
                "reason": "",
            }
            savings_rs = round(max(0.0, (ref_price or 0) - alt_price), 2) if ref_price else 0.0
            savings_pct = round((savings_rs / ref_price) * 100) if ref_price and ref_price > 0 and savings_rs > 0 else 0

            seen_names.add(alt_name.lower())
            equivalents.append({
                "name": alt_name,
                "manufacturer": alt_mfr or ("PMBJP (Govt. of India)" if is_ja else "Indian Generic"),
                "pack_size": alt_pack,
                "composition": alt_comp,
                "price": round(alt_price, 2),
                "savings_rs": savings_rs,
                "savings_pct": savings_pct,
                "source": "Jan Aushadhi (PMBJP)" if is_ja else "Market Generic",
                "is_jan_aushadhi": is_ja,
                "safety": alt_safety,
            })

    # Prioritize Jan Aushadhi & lowest cost alternatives, capped at max_results
    equivalents.sort(key=lambda x: (0 if x.get("is_jan_aushadhi") else 1, x.get("price", 999999)))
    return equivalents[:max_results], ref_price


@app.route('/scan-medicine', methods=['POST'])
def scan_medicine():
    """Scan a medicine strip/box/prescription via Gemini 2.5 Flash Vision (or text) and return thorough evaluation, real cheaper same-salt generics, and fair warnings."""
    try:
        import base64

        image_bytes = None
        mime_type = "image/jpeg"
        allergies = ""
        chronic_diseases = ""
        text_query = ""
        user_id = ""
        conversation_id = ""

        if request.content_type and "multipart/form-data" in request.content_type:
            file = request.files.get("image")
            if file:
                image_bytes = file.read()
                mime_type = file.mimetype or "image/jpeg"
            allergies = request.form.get("allergies", "")
            chronic_diseases = request.form.get("chronic_diseases", "")
            text_query = request.form.get("query", "")
            user_id = request.form.get("user_id", "")
            conversation_id = request.form.get("conversation_id", "")
        else:
            data = request.get_json(silent=True) or {}
            b64_data = data.get("image_base64", "")
            if b64_data:
                if "," in b64_data:
                    header, b64_data = b64_data.split(",", 1)
                    if "image/" in header:
                        mime_type = header.split(";")[0].split(":")[1]
                image_bytes = base64.b64decode(b64_data)
            mime_type = data.get("mime_type", mime_type)
            allergies = data.get("allergies", "")
            chronic_diseases = data.get("chronic_diseases", "")
            text_query = data.get("query", "")
            user_id = data.get("user_id", "")
            conversation_id = data.get("conversation_id", "")

        if not image_bytes and not text_query:
            return jsonify({"error": "Please upload a medicine strip photo or enter a medicine name."}), 400

        allowed_mimes = {"image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif"}
        if image_bytes:
            if mime_type.lower() not in allowed_mimes:
                mime_type = "image/jpeg"
            if len(image_bytes) > 4 * 1024 * 1024:
                return jsonify({"error": "Image is too large (max 4MB). Please retry with a closer photo."}), 413

        extracted = {
            "is_valid_medicine_image": True,
            "brand_name": text_query.strip(),
            "compositions": [text_query.strip()] if text_query.strip() else [],
            "dosage_form": "",
            "release_type": "",
            "manufacturer": "",
            "pack_size": "",
            "printed_price": None,
            "therapeutic_use": "",
            "key_usage_note": "",
            "schedule_note": "",
        }
        market_alternatives = []

        if image_bytes:
            if gemini_model is None:
                return jsonify({"error": "Vision model is currently unavailable. Please enter the medicine name as text instead."}), 503

            vision_prompt = (
                "You are an expert clinical pharmacist with high-precision OCR vision. "
                "Carefully inspect this image of a medicine strip, blister pack, bottle, box, or prescription.\n"
                "Read all printed text carefully (including small print on the back of the strip for active ingredients/salts, mg strength, MRP, and manufacturer).\n\n"
                "Return ONLY valid JSON (no markdown fences, no commentary) with these exact keys:\n"
                "{\n"
                '  "is_valid_medicine_image": true or false (false ONLY if the image is completely unrelated to medicine/prescription or totally unreadable),\n'
                '  "unreadable_reason": string (empty if valid; brief tip if blurry or not a medicine),\n'
                '  "brand_name": string (exact brand name printed on strip),\n'
                '  "compositions": array of exact active salts WITH strength, e.g. ["Amoxycillin (500mg)", "Clavulanic Acid (125mg)"],\n'
                '  "dosage_form": string (e.g. "Tablet", "Capsule", "Syrup", "Gel", "Inhaler"),\n'
                '  "release_type": string (e.g. "Immediate Release", "Sustained Release (SR)", "Extended Release (XR)", "Dispersible (DT)", or ""),\n'
                '  "manufacturer": string,\n'
                '  "pack_size": string (e.g. "10 Tablets", "15 Tablets", or ""),\n'
                '  "printed_price": number in INR if MRP is visible on the pack, otherwise null,\n'
                '  "therapeutic_use": string (1 clear plain-English sentence on what this medicine treats),\n'
                '  "key_usage_note": string (1 practical, balanced note such as food timing or completing prescribed course),\n'
                '  "schedule_note": string (e.g. "OTC" or "Prescription (Schedule H)" if applicable),\n'
                '  "market_alternatives": array of 3 to 5 REAL, currently market-available cheaper generic / Jan Aushadhi (PMBJP) / branded-generic medicines sold in India containing the EXACT SAME active salt(s) and exact strength. Each item MUST have:\n'
                '    {"name": string, "manufacturer": string, "pack_size": string, "composition": string, "estimated_price_inr": number, "is_jan_aushadhi": boolean}\n'
                "}\n"
                "IMPORTANT: Only suggest REAL market alternatives with the EXACT same active salt(s) and strength (never suggest a different drug class). Include the Jan Aushadhi (PMBJP) generic option first whenever one exists in the Indian market."
            )
            generate_content = getattr(gemini_model, 'generate_content')
            vision_resp = generate_content([
                vision_prompt,
                {"mime_type": mime_type, "data": image_bytes},
            ])
            raw_text = (vision_resp.text if hasattr(vision_resp, "text") else str(vision_resp)).strip()
            json_match = re.search(r'\{.*\}', raw_text, re.DOTALL)
            if json_match:
                parsed = json.loads(json_match.group())
                if parsed.get("is_valid_medicine_image") is False:
                    return jsonify({
                        "error": parsed.get("unreadable_reason")
                        or "Could not read a medicine strip clearly. Please hold the strip flat in good light so the brand and salt composition are visible."
                    }), 422
                extracted["brand_name"] = (parsed.get("brand_name") or "").strip()
                extracted["compositions"] = [str(c).strip() for c in (parsed.get("compositions") or []) if str(c).strip()]
                extracted["dosage_form"] = (parsed.get("dosage_form") or "").strip()
                extracted["release_type"] = (parsed.get("release_type") or "").strip()
                extracted["manufacturer"] = (parsed.get("manufacturer") or "").strip()
                extracted["pack_size"] = (parsed.get("pack_size") or "").strip()
                extracted["therapeutic_use"] = (parsed.get("therapeutic_use") or "").strip()
                extracted["key_usage_note"] = (parsed.get("key_usage_note") or "").strip()
                extracted["schedule_note"] = (parsed.get("schedule_note") or "").strip()
                market_alternatives = parsed.get("market_alternatives") or []
                try:
                    extracted["printed_price"] = float(parsed["printed_price"]) if parsed.get("printed_price") is not None else None
                except (TypeError, ValueError):
                    extracted["printed_price"] = None
        elif text_query and gemini_model is not None:
            # Enrich text-only lookup with exact composition, therapeutic use, and real market/Jan Aushadhi generics
            try:
                text_eval_prompt = (
                    f"You are an Indian clinical pharmacist. For the medicine or active salt '{text_query.strip()}', return ONLY valid JSON (no markdown):\n"
                    "{\n"
                    '  "brand_name": string,\n'
                    '  "compositions": array of exact active salts with strength,\n'
                    '  "dosage_form": string,\n'
                    '  "release_type": string,\n'
                    '  "manufacturer": string,\n'
                    '  "printed_price": number in INR (typical MRP in India) or null,\n'
                    '  "therapeutic_use": string (1 clear sentence),\n'
                    '  "key_usage_note": string (1 practical balanced note),\n'
                    '  "schedule_note": string,\n'
                    '  "market_alternatives": array of 3 to 5 REAL market-available cheaper generic / Jan Aushadhi (PMBJP) options in India with the EXACT SAME active salt(s) and strength:\n'
                    '    [{"name": string, "manufacturer": string, "pack_size": string, "composition": string, "estimated_price_inr": number, "is_jan_aushadhi": boolean}]\n'
                    "}"
                )
                generate_content = getattr(gemini_model, 'generate_content')
                text_resp = generate_content(text_eval_prompt)
                raw_t = (text_resp.text if hasattr(text_resp, "text") else str(text_resp)).strip()
                m_t = re.search(r'\{.*\}', raw_t, re.DOTALL)
                if m_t:
                    parsed_t = json.loads(m_t.group())
                    extracted["brand_name"] = (parsed_t.get("brand_name") or text_query).strip()
                    if parsed_t.get("compositions"):
                        extracted["compositions"] = [str(c).strip() for c in parsed_t["compositions"] if str(c).strip()]
                    extracted["dosage_form"] = (parsed_t.get("dosage_form") or "").strip()
                    extracted["release_type"] = (parsed_t.get("release_type") or "").strip()
                    extracted["manufacturer"] = (parsed_t.get("manufacturer") or "").strip()
                    extracted["therapeutic_use"] = (parsed_t.get("therapeutic_use") or "").strip()
                    extracted["key_usage_note"] = (parsed_t.get("key_usage_note") or "").strip()
                    extracted["schedule_note"] = (parsed_t.get("schedule_note") or "").strip()
                    market_alternatives = parsed_t.get("market_alternatives") or []
                    try:
                        extracted["printed_price"] = float(parsed_t["printed_price"]) if parsed_t.get("printed_price") is not None else None
                    except (TypeError, ValueError):
                        pass
            except Exception as enrich_err:
                logger.warning(f"Text medicine enrichment skipped: {enrich_err}")

        equivalents, ref_price = _find_generic_equivalents(
            extracted["compositions"],
            brand_name=extracted["brand_name"],
            printed_price=extracted["printed_price"],
            allergies=allergies,
            chronic_diseases=chronic_diseases,
            market_alternatives=market_alternatives,
        )

        # Fair, balanced profile safety check on the scanned medicine's active salt(s)
        scanned_med_dict = [{
            "name": extracted["brand_name"] or "Scanned Medicine",
            "short_composition1": extracted["compositions"][0] if len(extracted["compositions"]) > 0 else "",
            "short_composition2": extracted["compositions"][1] if len(extracted["compositions"]) > 1 else "",
            "manufacturer_name": extracted["manufacturer"],
            "price(₹)": extracted["printed_price"] or ref_price,
        }]
        scanned_safety_list = check_medicine_conflicts(scanned_med_dict, allergies, chronic_diseases)
        scanned_safety = scanned_safety_list[0] if scanned_safety_list else None

        has_profile_data = bool(
            (allergies or "").strip().lower() not in ("", "none", "none reported", "no", "na", "n/a")
            or (chronic_diseases or "").strip().lower() not in ("", "none", "none reported", "no", "na", "n/a")
        )
        if scanned_safety and scanned_safety.get("status") == "safe":
            scanned_safety["badge"] = (
                "No Conflict With Your Health Profile"
                if has_profile_data
                else "Same-Salt Generic Match Ready"
            )
            scanned_safety["reason"] = (
                ""
                if has_profile_data
                else "No allergy profile set yet — add allergies in Family Locker for automatic conflict screening."
            )

        release_hint = (
            f" and release type ({extracted['release_type']})"
            if extracted.get("release_type")
            else " and release type (e.g., regular vs SR/XR)"
        )
        bioequivalence_note = (
            f"All listed alternatives contain the exact same active salt(s) as {extracted['brand_name'] or 'your scanned strip'} "
            f"and provide equivalent therapeutic effect at a lower cost. Simply confirm the matching strength (mg){release_hint} "
            "with your pharmacist when purchasing."
        )

        # Save scanned medicine directly into the active thread's persistent memory so Dr. Vaani never forgets it
        mem_key = None
        auth_user = get_authenticated_user()
        if auth_user and conversation_id:
            mem_key = f"{auth_user['user_id']}:{conversation_id}"
        elif user_id:
            mem_key = user_id

        if mem_key:
            if mem_key not in chat_context:
                initialize_user_context(mem_key)
            chat_context[mem_key]["scanned_medicines"].append({
                "brand_name": extracted["brand_name"],
                "compositions": extracted["compositions"],
                "therapeutic_use": extracted["therapeutic_use"],
                "printed_price": extracted["printed_price"] or ref_price,
                "cheapest_generic": equivalents[0]["name"] if equivalents else "",
                "cheapest_price": equivalents[0]["price"] if equivalents else None,
            })

        return jsonify({
            "scanned": extracted,
            "reference_price": ref_price,
            "scanned_safety": scanned_safety,
            "bioequivalence_note": bioequivalence_note,
            "equivalents": equivalents,
            "vision_engine": "Gemini 2.5 Flash Vision",
        })
    except Exception as e:
        logger.error(f"Error in /scan-medicine: {str(e)}")
        return jsonify({"error": f"Failed to scan medicine: {str(e)}"}), 500


@app.route('/analyze-visual', methods=['POST'])
def analyze_visual_symptom():
    """Clinical visual triage for wounds, burns, rashes, swelling, eye/skin lesions via Gemini 2.5 Flash Vision."""
    try:
        import base64

        image_bytes = None
        mime_type = "image/jpeg"
        user_note = ""
        allergies = ""
        chronic_diseases = ""
        age = ""
        gender = ""
        user_id = ""
        conversation_id = ""

        if request.content_type and "multipart/form-data" in request.content_type:
            file = request.files.get("image")
            if file:
                image_bytes = file.read()
                mime_type = file.mimetype or "image/jpeg"
            user_note = request.form.get("user_note", "")
            allergies = request.form.get("allergies", "")
            chronic_diseases = request.form.get("chronic_diseases", "")
            age = request.form.get("age", "")
            gender = request.form.get("gender", "")
            user_id = request.form.get("user_id", "")
            conversation_id = request.form.get("conversation_id", "")
        else:
            data = request.get_json(silent=True) or {}
            b64_data = data.get("image_base64", "")
            if b64_data:
                if "," in b64_data:
                    header, b64_data = b64_data.split(",", 1)
                    if "image/" in header:
                        mime_type = header.split(";")[0].split(":")[1]
                image_bytes = base64.b64decode(b64_data)
            mime_type = data.get("mime_type", mime_type)
            user_note = str(data.get("user_note") or "").strip()
            allergies = str(data.get("allergies") or "").strip()
            chronic_diseases = str(data.get("chronic_diseases") or "").strip()
            age = str(data.get("age") or "").strip()
            gender = str(data.get("gender") or "").strip()
            user_id = str(data.get("user_id") or "").strip()
            conversation_id = str(data.get("conversation_id") or "").strip()

        if not image_bytes:
            return jsonify({"error": "Please attach a clear photo of the wound, burn, rash, or visible symptom."}), 400

        allowed_mimes = {"image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif"}
        if mime_type.lower() not in allowed_mimes:
            mime_type = "image/jpeg"
        if len(image_bytes) > 4 * 1024 * 1024:
            return jsonify({"error": "Image is too large (max 4MB). Please retry with a closer photo."}), 413

        if gemini_model is None:
            return jsonify({"error": "Visual triage is currently unavailable. Please describe your symptoms in text."}), 503

        profile_bits = []
        if age:
            profile_bits.append(f"Age: {age}")
        if gender:
            profile_bits.append(f"Gender: {gender}")
        if allergies:
            profile_bits.append(f"Allergies: {allergies}")
        if chronic_diseases:
            profile_bits.append(f"Chronic Conditions: {chronic_diseases}")
        patient_profile_line = "; ".join(profile_bits) if profile_bits else "Not provided yet"

        visual_prompt = (
            "You are Dr. Vaani, an emergency-trained clinical visual triage assistant powered by Gemini 2.5 Flash Vision.\n"
            "Carefully evaluate the attached photo for visible medical concerns such as burns (including deep foot/hand/joint burns), "
            "deep or open wounds, lacerations, diabetic foot ulcers, skin rashes, swelling, insect bites, bruising, eye redness, or oral lesions.\n\n"
            f"Patient Context: {patient_profile_line}\n"
            f"Patient Note: {user_note or '(No additional text note provided)'}\n\n"
            "CRITICAL CLINICAL SAFETY RULES:\n"
            "1. If the photo is clearly a MEDICINE STRIP / BLISTER PACK / PILL BOTTLE / PRESCRIPTION rather than a body/symptom photo, "
            "set \"detected_category\": \"medicine_strip\" and \"is_valid_health_image\": true so the app can route the user to the dedicated Strip Scanner.\n"
            "2. If the photo is completely unrelated to health or too blurry to evaluate, set \"is_valid_health_image\": false with a helpful tip.\n"
            "3. NEVER give a definitive diagnosis from a photo alone; describe objective visible features and possible causes clearly.\n"
            "4. HIGH-RISK ESCALATION: Always set \"urgency_level\": \"emergency\" for deep/charred/white/leathery burns, burns or deep wounds on the foot/hands/face/genitals/major joints, "
            "deep gaping wounds, heavy bleeding, signs of spreading infection (pus, red streaks, necrosis, black eschar), OR ANY foot wound/burn in a patient with Diabetes or poor circulation!\n"
            "5. If the patient has Diabetes (in Chronic Conditions or Patient Note) and the image shows a foot/leg wound or burn, populate \"patient_risk_alert\" with a clear, urgent diabetic-foot warning.\n"
            "6. In \"what_not_to_do\", warn against dangerous home remedies (e.g., never apply ice, toothpaste, butter, raw oil, or pop blisters on burns; never pack deep wounds with unsterile powders).\n"
            "7. Acknowledge honestly that a 2D smartphone photo cannot measure subsurface burn depth, deep-tissue infection, or microvascular blood flow — especially across darker skin tones.\n\n"
            "Return ONLY valid JSON (no markdown fences, no commentary) with these exact keys:\n"
            "{\n"
            '  "is_valid_health_image": true or false,\n'
            '  "unreadable_reason": string,\n'
            '  "detected_category": "wound_or_burn" | "skin_condition" | "swelling_or_injury" | "eye_or_oral" | "medicine_strip" | "other",\n'
            '  "title": string (short clinical label, e.g. "Deep Burn Wound on Foot"),\n'
            '  "urgency_level": "emergency" | "urgent_doctor" | "routine_care",\n'
            '  "urgency_label": string (e.g. "Emergency — Seek ER / Burn Care Now", "See a Doctor Within 24 Hours", or "Home First Aid & Monitor"),\n'
            '  "visual_findings": array of 2 to 4 crisp objective observations visible in the photo,\n'
            '  "possible_causes": array of 2 to 3 non-diagnostic possibilities (e.g. "Deep partial-thickness thermal burn"),\n'
            '  "immediate_first_aid": array of 3 to 5 safe, actionable immediate care steps,\n'
            '  "what_not_to_do": array of 2 to 4 critical mistakes to avoid,\n'
            '  "red_flags": array of 3 to 4 warning signs requiring immediate ER care,\n'
            '  "patient_risk_alert": string (specific alert cross-checking diabetes/allergies/age, or empty string if none),\n'
            '  "recommended_specialty": string (search-ready doctor specialty, e.g. "emergency room burn wound care hospital", "podiatrist diabetic foot clinic", "dermatologist clinic", "orthopedic doctor"),\n'
            '  "concise_summary": string (2-sentence plain-English triage summary for chat continuity),\n'
            '  "clinical_limitation_note": string (1 honest sentence noting 2D photo limits on subsurface depth/perfusion and advising in-person exam)\n'
            "}"
        )

        generate_content = getattr(gemini_model, 'generate_content')
        vision_resp = generate_content([
            visual_prompt,
            {"mime_type": mime_type, "data": image_bytes},
        ])
        raw_text = (vision_resp.text if hasattr(vision_resp, "text") else str(vision_resp)).strip()
        json_match = re.search(r'\{.*\}', raw_text, re.DOTALL)
        if not json_match:
            return jsonify({"error": "Could not evaluate this photo clearly. Please retake in bright, steady lighting."}), 422

        parsed = json.loads(json_match.group())
        if parsed.get("is_valid_health_image") is False:
            return jsonify({
                "error": parsed.get("unreadable_reason")
                or "This image does not appear to show a clear health symptom, wound, or injury. Please take a well-lit, focused photo."
            }), 422

        urgency = parsed.get("urgency_level")
        if urgency not in ("emergency", "urgent_doctor", "routine_care"):
            urgency = "urgent_doctor"

        # Safety guardrail: enforce emergency escalation if diabetes + foot/wound/burn detected
        combined_text = f"{user_note} {chronic_diseases} {parsed.get('title', '')} {parsed.get('concise_summary', '')}".lower()
        patient_risk_alert = str(parsed.get("patient_risk_alert") or "").strip()
        if "diabet" in combined_text and any(k in combined_text for k in ("foot", "toe", "heel", "sole", "burn", "ulcer", "wound")):
            urgency = "emergency"
            if not patient_risk_alert:
                patient_risk_alert = (
                    "High-Risk Diabetic Foot Alert: Because of diabetes, nerve damage and reduced circulation can hide deep tissue injury or infection. "
                    "Seek immediate in-person evaluation at an ER or diabetic foot/wound clinic today."
                )

        assessment = {
            "is_valid_health_image": True,
            "detected_category": str(parsed.get("detected_category") or "wound_or_burn"),
            "title": str(parsed.get("title") or "Visual Health Evaluation").strip()[:100],
            "urgency_level": urgency,
            "urgency_label": str(
                parsed.get("urgency_label")
                or (
                    "Emergency — Seek ER Care Now"
                    if urgency == "emergency"
                    else "See a Doctor Within 24 Hours"
                    if urgency == "urgent_doctor"
                    else "Home First Aid & Monitor"
                )
            ).strip(),
            "visual_findings": [str(x).strip() for x in (parsed.get("visual_findings") or []) if str(x).strip()][:5],
            "possible_causes": [str(x).strip() for x in (parsed.get("possible_causes") or []) if str(x).strip()][:4],
            "immediate_first_aid": [str(x).strip() for x in (parsed.get("immediate_first_aid") or []) if str(x).strip()][:6],
            "what_not_to_do": [str(x).strip() for x in (parsed.get("what_not_to_do") or []) if str(x).strip()][:5],
            "red_flags": [str(x).strip() for x in (parsed.get("red_flags") or []) if str(x).strip()][:5],
            "patient_risk_alert": patient_risk_alert,
            "recommended_specialty": str(parsed.get("recommended_specialty") or "emergency room wound care doctor").strip(),
            "concise_summary": str(parsed.get("concise_summary") or "").strip(),
            "clinical_limitation_note": str(
                parsed.get("clinical_limitation_note")
                or "A standard phone photo only captures surface pixels and cannot measure deep burn depth, sub-surface infection, or blood flow — an in-person clinical exam is essential."
            ).strip(),
            "vision_engine": "Gemini 2.5 Flash Vision",
        }

        # Persist visual assessment into thread memory so follow-up questions in the same chat remember the wound/burn
        auth_user = get_authenticated_user()
        clerk_uid = auth_user["user_id"] if auth_user else None
        mem_key = f"{clerk_uid}:{conversation_id}" if (clerk_uid and conversation_id) else (user_id or None)
        updated_summary = ""
        saved_conv_id = conversation_id or None

        if mem_key:
            if mem_key not in chat_context:
                initialize_user_context(mem_key)
            chat_context[mem_key]["visual_assessments"].append(assessment)
            if not chat_context[mem_key].get("active_topic") and assessment["detected_category"] != "medicine_strip":
                chat_context[mem_key]["active_topic"] = assessment["title"]
            add_to_chat_history(mem_key, "user", user_note or f"[Shared photo: {assessment['title']}]")
            add_to_chat_history(mem_key, "assistant", f"Visual triage ({assessment['urgency_label']}): {assessment['concise_summary']}")
            updated_summary = _update_rolling_memory_summary(
                mem_key,
                clerk_user_id=clerk_uid if (clerk_uid and neon_db.is_db_configured()) else None,
                conversation_id=conversation_id if (clerk_uid and neon_db.validate_uuid(conversation_id)) else None,
                force=True,
            )

        # Save user + assistant visual triage messages to Neon when signed in
        saved_msg_id = None
        if clerk_uid and neon_db.is_db_configured():
            try:
                if not (saved_conv_id and neon_db.validate_uuid(saved_conv_id)):
                    created = neon_db.create_conversation(
                        clerk_uid,
                        title=assessment["title"] or "Visual Symptom Check",
                        patient_profile={
                            k: v for k, v in {
                                "age": age,
                                "gender": gender,
                                "allergies": allergies,
                                "chronic_diseases": chronic_diseases,
                            }.items() if v
                        },
                    )
                    saved_conv_id = created["id"]
                neon_db.add_message(
                    clerk_uid,
                    saved_conv_id,
                    "user",
                    user_note or f"Uploaded photo for visual evaluation ({assessment['title']})",
                )
                saved_a = neon_db.add_message(
                    clerk_uid,
                    saved_conv_id,
                    "assistant",
                    assessment["concise_summary"] or assessment["title"],
                    metadata={
                        "visualAssessment": assessment,
                        "currentLanguage": "en",
                    },
                )
                if saved_a:
                    saved_msg_id = saved_a["id"]
                if updated_summary:
                    neon_db.update_conversation(clerk_uid, saved_conv_id, summary=updated_summary)
            except Exception as db_err:
                logger.warning(f"Failed persisting visual assessment to Neon: {db_err}")

        return jsonify({
            "assessment": assessment,
            "memory_summary": updated_summary,
            **({"conversation_id": saved_conv_id} if saved_conv_id else {}),
            **({"message_id": saved_msg_id} if saved_msg_id else {}),
            **({"title": assessment["title"]} if saved_conv_id else {}),
        })
    except Exception as e:
        logger.error(f"Error in /analyze-visual: {str(e)}")
        return jsonify({"error": f"Failed to evaluate image: {str(e)}"}), 500


# ============================================================================
# Region-Specific Live Consultation Helplines (External Tool Calls + Grounding)
# ============================================================================
HELPLINE_CACHE = {}
HELPLINE_CACHE_TTL_SECONDS = 6 * 60 * 60  # Refresh every 6 hours

VERIFIED_REGIONAL_HELPLINES = {
    "IN": {
        "country_name": "India",
        "default_helplines": [
            {
                "name": "National Emergency (Police / Fire / Medical)",
                "number": "112",
                "tel_href": "tel:112",
                "category": "emergency",
                "hours": "24/7",
                "description": "Pan-India single emergency response number.",
                "verified_via": "Govt. of India ERSS",
            },
            {
                "name": "Emergency Ambulance",
                "number": "108",
                "tel_href": "tel:108",
                "category": "emergency",
                "hours": "24/7",
                "description": "Free emergency medical ambulance across most Indian states.",
                "verified_via": "National Health Mission",
            },
            {
                "name": "State Health & Medical Advice Helpline",
                "number": "104",
                "tel_href": "tel:104",
                "category": "telehealth",
                "hours": "24/7",
                "description": "Free doctor advice, hospital guidance & non-emergency medical consultation.",
                "verified_via": "National Health Mission",
            },
            {
                "name": "Tele-MANAS Mental Health Helpline",
                "number": "14416",
                "tel_href": "tel:14416",
                "category": "mental_health",
                "hours": "24/7",
                "description": "Free 24x7 national mental health & counseling helpline (also 1-800-891-4416).",
                "verified_via": "MoHFW India",
            },
            {
                "name": "eSanjeevani Free Govt Doctor Video Consult",
                "number": "esanjeevani.mohfw.gov.in",
                "url": "https://esanjeevani.mohfw.gov.in/",
                "category": "telehealth",
                "hours": "Daily OPD",
                "description": "Official Ministry of Health free online doctor consultation portal.",
                "verified_via": "MoHFW India",
            },
        ],
    },
    "US": {
        "country_name": "United States",
        "default_helplines": [
            {
                "name": "Emergency Medical Services",
                "number": "911",
                "tel_href": "tel:911",
                "category": "emergency",
                "hours": "24/7",
                "description": "Immediate ambulance, fire, and emergency response.",
                "verified_via": "US 911",
            },
            {
                "name": "Suicide & Crisis Lifeline",
                "number": "988",
                "tel_href": "tel:988",
                "category": "mental_health",
                "hours": "24/7",
                "description": "Free confidential crisis & mental health support.",
                "verified_via": "SAMHSA",
            },
            {
                "name": "Poison Control Center",
                "number": "1-800-222-1222",
                "tel_href": "tel:18002221222",
                "category": "poison",
                "hours": "24/7",
                "description": "Free expert guidance for medicine overdoses or poisonings.",
                "verified_via": "America's Poison Centers",
            },
        ],
    },
    "GB": {
        "country_name": "United Kingdom",
        "default_helplines": [
            {
                "name": "Emergency Services",
                "number": "999",
                "tel_href": "tel:999",
                "category": "emergency",
                "hours": "24/7",
                "description": "Life-threatening emergencies & ambulance dispatch.",
                "verified_via": "UK Emergency Services",
            },
            {
                "name": "NHS 111 Medical Advice",
                "number": "111",
                "tel_href": "tel:111",
                "category": "telehealth",
                "hours": "24/7",
                "description": "Free 24x7 NHS urgent medical advice and doctor triage.",
                "verified_via": "NHS",
            },
        ],
    },
    "CA": {
        "country_name": "Canada",
        "default_helplines": [
            {
                "name": "Emergency Services",
                "number": "911",
                "tel_href": "tel:911",
                "category": "emergency",
                "hours": "24/7",
                "description": "Immediate ambulance and emergency dispatch.",
                "verified_via": "Canada 911",
            },
            {
                "name": "Health Info & Nurse Advice",
                "number": "811",
                "tel_href": "tel:811",
                "category": "telehealth",
                "hours": "24/7",
                "description": "Free 24x7 provincial registered nurse health line.",
                "verified_via": "Health Canada",
            },
            {
                "name": "Suicide Crisis Helpline",
                "number": "988",
                "tel_href": "tel:988",
                "category": "mental_health",
                "hours": "24/7",
                "description": "Free national mental health crisis support.",
                "verified_via": "Public Health Agency of Canada",
            },
        ],
    },
    "AU": {
        "country_name": "Australia",
        "default_helplines": [
            {
                "name": "Emergency Services",
                "number": "000",
                "tel_href": "tel:000",
                "category": "emergency",
                "hours": "24/7",
                "description": "Ambulance, fire, and emergency response.",
                "verified_via": "Triple Zero Australia",
            },
            {
                "name": "Healthdirect 24x7 Nurse Advice",
                "number": "1800 022 222",
                "tel_href": "tel:1800022222",
                "category": "telehealth",
                "hours": "24/7",
                "description": "Free Australian government health advice line.",
                "verified_via": "Healthdirect Australia",
            },
        ],
    },
    "AE": {
        "country_name": "United Arab Emirates",
        "default_helplines": [
            {
                "name": "Ambulance / Medical Emergency",
                "number": "998",
                "tel_href": "tel:998",
                "category": "emergency",
                "hours": "24/7",
                "description": "UAE National Ambulance emergency medical response.",
                "verified_via": "UAE National Ambulance",
            },
            {
                "name": "MoHAP / DHA Health Support",
                "number": "800 11111",
                "tel_href": "tel:80011111",
                "category": "telehealth",
                "hours": "24/7",
                "description": "UAE Ministry of Health & Prevention helpline.",
                "verified_via": "UAE MoHAP",
            },
        ],
    },
    "SG": {
        "country_name": "Singapore",
        "default_helplines": [
            {
                "name": "Emergency Ambulance (SCDF)",
                "number": "995",
                "tel_href": "tel:995",
                "category": "emergency",
                "hours": "24/7",
                "description": "Singapore Civil Defence Force emergency ambulance.",
                "verified_via": "SCDF",
            },
            {
                "name": "Non-Emergency Ambulance",
                "number": "1777",
                "tel_href": "tel:1777",
                "category": "telehealth",
                "hours": "24/7",
                "description": "Non-emergency medical transport and clinical guidance.",
                "verified_via": "MOH Singapore",
            },
        ],
    },
}


def _external_http_get_json(url, headers=None, timeout=3.5):
    """Perform a safe external HTTP GET returning parsed JSON or None."""
    req_headers = {"User-Agent": "AIDoctorHealthApp/1.0 (https://ai-doctor-app.vercel.app)"}
    if headers:
        req_headers.update(headers)
    try:
        if http_requests is not None:
            resp = http_requests.get(url, headers=req_headers, timeout=timeout)
            if resp.status_code == 200:
                return resp.json()
            return None
        req = urllib.request.Request(url, headers=req_headers)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status == 200:
                return json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        logger.warning(f"External HTTP lookup failed for {url[:60]}: {exc}")
    return None


def _reverse_geocode_coords(lat, lng):
    """External tool call: reverse-geocode coordinates via OpenStreetMap Nominatim."""
    try:
        lat_f = float(lat)
        lng_f = float(lng)
    except (TypeError, ValueError):
        return None
    if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lng_f <= 180.0):
        return None
    url = f"https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat={lat_f:.5f}&lon={lng_f:.5f}&accept-language=en"
    data = _external_http_get_json(url, timeout=3.5)
    if not isinstance(data, dict):
        return None
    addr = data.get("address") or {}
    return {
        "country_code": str(addr.get("country_code") or "").upper(),
        "country_name": str(addr.get("country") or "").strip(),
        "region": str(addr.get("state") or addr.get("region") or addr.get("county") or "").strip(),
        "city": str(addr.get("city") or addr.get("town") or addr.get("village") or addr.get("suburb") or "").strip(),
        "source": "Nominatim Reverse Geocode",
    }


def _live_verify_regional_helplines_with_search(country_name, region="", city="", country_code="IN"):
    """External tool call: verify & enrich up-to-date official region/state medical helplines via Gemini Google Search Grounding."""
    if not (gemini_available and genai is not None):
        return None
    location_desc = ", ".join(p for p in [city, region, country_name] if p) or country_name or "India"
    prompt = (
        f"Look up the CURRENT, OFFICIAL government emergency medical, ambulance, 24x7 doctor/health consultation, "
        f"and mental health helpline phone numbers for {location_desc} ({country_code}).\n"
        "Include any official state or city health helpline if applicable in addition to national numbers.\n"
        "Return ONLY valid JSON (no markdown fences) with this exact structure:\n"
        '{"helplines": [{"name": string, "number": string, "category": "emergency"|"telehealth"|"mental_health"|"poison", '
        '"hours": string, "description": string, "url": string (optional official website), "verified_via": string}]}\n'
        "CRITICAL: Only include real, verified, currently active official numbers. Never invent numbers."
    )
    try:
        # Try Gemini Google Search Grounding tool first so numbers stay live & up to date
        grounded_model = genai.GenerativeModel(
            "gemini-2.5-flash",
            tools="google_search_retrieval",
        )
        resp = grounded_model.generate_content(prompt)
        raw = (resp.text if hasattr(resp, "text") and resp.text else "").strip()
        m = re.search(r'\{.*\}', raw, re.DOTALL)
        if m:
            parsed = json.loads(m.group())
            items = parsed.get("helplines")
            if isinstance(items, list) and len(items) >= 2:
                cleaned = []
                for item in items[:6]:
                    if not isinstance(item, dict):
                        continue
                    num = str(item.get("number") or "").strip()
                    name = str(item.get("name") or "").strip()
                    if not (num and name):
                        continue
                    digits = re.sub(r'[^0-9+]', '', num)
                    cleaned.append({
                        "name": name[:90],
                        "number": num[:40],
                        "tel_href": f"tel:{digits}" if len(digits) >= 3 else "",
                        "url": str(item.get("url") or "").strip() if str(item.get("url") or "").startswith("https://") else "",
                        "category": item.get("category") if item.get("category") in ("emergency", "telehealth", "mental_health", "poison") else "telehealth",
                        "hours": str(item.get("hours") or "24/7")[:30],
                        "description": str(item.get("description") or "")[:160],
                        "verified_via": str(item.get("verified_via") or "Live Search Verified")[:60],
                    })
                if cleaned:
                    return cleaned
    except Exception as search_err:
        logger.info(f"Live Google Search grounding unavailable/skipped ({search_err}); using verified directory.")
    return None


def _build_nearby_maps_url(query_term, lat=None, lng=None, city="", region=""):
    """Build a direct one-click Google Maps search URL for nearby doctors or pharmacies."""
    try:
        if lat is not None and lng is not None:
            lat_f = float(lat)
            lng_f = float(lng)
            if -90.0 <= lat_f <= 90.0 and -180.0 <= lng_f <= 180.0:
                encoded_q = urllib.parse.quote_plus(query_term)
                return f"https://www.google.com/maps/search/{encoded_q}/@{lat_f:.5f},{lng_f:.5f},14z"
    except (TypeError, ValueError):
        pass
    loc_suffix = " ".join(p for p in [city, region] if p).strip()
    full_q = f"{query_term} near {loc_suffix}" if loc_suffix else f"{query_term} near me"
    return f"https://www.google.com/maps/search/?api=1&query={urllib.parse.quote_plus(full_q)}"


@app.route('/helplines', methods=['GET', 'POST'])
def get_region_helplines():
    """Return accurate, up-to-date region-specific medical consultation & emergency helplines using external tool calls."""
    try:
        payload = request.get_json(silent=True) or {} if request.method == 'POST' else {}
        lat = payload.get("lat") if "lat" in payload else request.args.get("lat")
        lng = payload.get("lng") if "lng" in payload else request.args.get("lng")
        country_code = str(payload.get("country_code") or request.args.get("country_code") or "").upper().strip()
        region = str(payload.get("region") or request.args.get("region") or "").strip()
        city = str(payload.get("city") or request.args.get("city") or "").strip()
        country_name = str(payload.get("country_name") or "").strip()
        force_live = bool(payload.get("live", True))
        detection_source = "Default (India)"

        # 1. Precise browser coordinates -> External Nominatim reverse-geocode tool call
        if lat is not None and lng is not None:
            geo = _reverse_geocode_coords(lat, lng)
            if geo and geo.get("country_code"):
                country_code = geo["country_code"]
                country_name = geo.get("country_name") or country_name
                region = geo.get("region") or region
                city = geo.get("city") or city
                detection_source = geo["source"]

        # 2. Vercel edge geolocation headers (automatically injected in Vercel production)
        if not country_code:
            v_country = (request.headers.get("X-Vercel-IP-Country") or "").upper().strip()
            if v_country:
                country_code = v_country
                region = region or urllib.parse.unquote(request.headers.get("X-Vercel-IP-Country-Region") or "").strip()
                city = city or urllib.parse.unquote(request.headers.get("X-Vercel-IP-City") or "").strip()
                detection_source = "Vercel Edge Geo"

        # 3. External IP geolocation lookup fallback when running locally without headers
        if not country_code:
            ip_geo = _external_http_get_json("https://ipapi.co/json/", timeout=2.5)
            if isinstance(ip_geo, dict) and ip_geo.get("country_code"):
                country_code = str(ip_geo.get("country_code")).upper().strip()
                country_name = str(ip_geo.get("country_name") or "").strip()
                region = region or str(ip_geo.get("region") or "").strip()
                city = city or str(ip_geo.get("city") or "").strip()
                detection_source = "IP Geolocation"

        if not country_code:
            country_code = "IN"

        curated = VERIFIED_REGIONAL_HELPLINES.get(country_code)
        if not country_name:
            country_name = curated["country_name"] if curated else country_code

        cache_key = f"{country_code}:{region.lower()}:{city.lower()}"
        cached_entry = HELPLINE_CACHE.get(cache_key)
        now_ts = time.time()

        live_verified = False
        helplines = None
        if cached_entry and (now_ts - cached_entry["ts"]) < HELPLINE_CACHE_TTL_SECONDS:
            helplines = cached_entry["helplines"]
            live_verified = cached_entry["live_verified"]
        else:
            # Attempt live external search tool verification to stay up-to-date and capture state/city helplines
            if force_live and (not curated or region or city):
                live_results = _live_verify_regional_helplines_with_search(
                    country_name=country_name,
                    region=region,
                    city=city,
                    country_code=country_code,
                )
                if live_results:
                    helplines = live_results
                    live_verified = True

            if not helplines:
                if curated:
                    helplines = curated["default_helplines"]
                else:
                    helplines = [
                        {
                            "name": "International Emergency Number",
                            "number": "112",
                            "tel_href": "tel:112",
                            "category": "emergency",
                            "hours": "24/7",
                            "description": "Standard GSM emergency number routed to local emergency services.",
                            "verified_via": "ITU Standard",
                        }
                    ]

            HELPLINE_CACHE[cache_key] = {
                "ts": now_ts,
                "helplines": helplines,
                "live_verified": live_verified,
            }

        region_label = ", ".join(p for p in [city, region, country_name] if p) or country_name
        pharmacy_query = "Jan Aushadhi Kendra generic pharmacy" if country_code == "IN" else "pharmacy"

        return jsonify({
            "country_code": country_code,
            "country_name": country_name,
            "region": region,
            "city": city,
            "region_label": region_label,
            "detection_source": detection_source,
            "live_verified": live_verified,
            "helplines": helplines,
            "nearby_doctor_url": _build_nearby_maps_url("doctor clinic hospital", lat=lat, lng=lng, city=city, region=region),
            "nearby_pharmacy_url": _build_nearby_maps_url(pharmacy_query, lat=lat, lng=lng, city=city, region=region),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        })
    except Exception as exc:
        logger.error(f"Error in /helplines: {exc}")
        return jsonify({
            "country_code": "IN",
            "country_name": "India",
            "region_label": "India",
            "live_verified": False,
            "helplines": VERIFIED_REGIONAL_HELPLINES["IN"]["default_helplines"],
            "nearby_doctor_url": "https://www.google.com/maps/search/?api=1&query=doctor+clinic+near+me",
            "nearby_pharmacy_url": "https://www.google.com/maps/search/?api=1&query=Jan+Aushadhi+Kendra+near+me",
            "updated_at": datetime.now(timezone.utc).isoformat(),
        })


@app.route('/arena', methods=['POST'])
def arena():
    try:
        # Get user message and user ID from request
        data = request.get_json()
        user_message = data.get('message', '') if data else ''
        user_id = data.get('user_id', 'default_user') if data else 'default_user'
        
        if not user_message:
            return jsonify({"error": "Message is required"}), 400
        
        # Use ThreadPoolExecutor to run the model requests concurrently
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as executor:
            # Submit tasks to the executor
            gemini_future = executor.submit(get_arena_response, user_id, "gemini", user_message)
            glm_future = executor.submit(get_arena_response, user_id, "glm", user_message)
            openrouter_future = executor.submit(get_arena_response, user_id, "openrouter", user_message)
            
            # Get results from the futures with timeout
            try:
                gemini_response = gemini_future.result(timeout=30)
            except Exception as e:
                logger.error(f"Error getting Gemini response: {str(e)}")
                gemini_response = "Gemini model is currently unavailable. Please try again later."
            
            try:
                glm_response = glm_future.result(timeout=30)
            except Exception as e:
                logger.error(f"Error getting GLM response: {str(e)}")
                glm_response = "GLM model is currently unavailable. Please try again later."
            
            try:
                openrouter_response = openrouter_future.result(timeout=30)
            except Exception as e:
                logger.error(f"Error getting OpenRouter response: {str(e)}")
                openrouter_response = "OpenRouter model is currently unavailable. Please try again later."
        
        return jsonify({
            "responses": {
                "gemini": gemini_response,
                "glm": glm_response,
                "openrouter": openrouter_response
            }
        })
    
    except Exception as e:
        logger.error(f"Error in arena endpoint: {str(e)}")
        return jsonify({"error": f"Arena service error: {str(e)}"}), 500

# Placeholder functions for GLM and OpenRouter responses
def generate_glm_response(prompt):
    """Generate a response using GLM model"""
    global glm_client
    
    if glm_client is None:
        logger.error("GLM client not initialized")
        return "GLM model is not available at the moment."
    
    try:
        # Use the zhipuai client to generate a response
        response = glm_client.chat.completions.create(
            model="glm-4.5",  # Using GLM-4-Plus model
            messages=[
                {"role": "system", "content": "You are Dr. Vaani, a friendly AI medical assistant powered by GLM 4.5. Your task is to collect patient information and provide structured medical advice."},
                {"role": "user", "content": prompt}
            ],
            temperature=0.7
        )
        return response.choices[0].message.content
    except Exception as e:
        logger.error(f"Error generating content with GLM: {str(e)}")
        return "I'm currently experiencing technical difficulties with GLM. Please try again later."

def generate_openrouter_response(prompt):
    """Generate a response using OpenRouter model"""
    global openrouter_client
    
    if openrouter_client is None:
        logger.error("OpenRouter client not initialized")
        return "OpenRouter model is not available at the moment."
    
    try:
        # Use the openai client to generate a response
        response = openrouter_client.chat.completions.create(
            model="openai/gpt-3.5-turbo",  # Using GPT-3.5 Turbo via OpenRouter
            messages=[
                {"role": "system", "content": "You are Dr. Vaani, a friendly AI medical assistant powered by GPT-3.5 Turbo. Your task is to collect patient information and provide structured medical advice."},
                {"role": "user", "content": prompt}
            ],
            temperature=0.7
        )
        return response.choices[0].message.content
    except Exception as e:
        logger.error(f"Error generating content with OpenRouter: {str(e)}")
        return "I'm currently experiencing technical difficulties with OpenRouter. Please try again later."

# Endpoint for translating text to a target language
@app.route('/translate', methods=['POST'])
def translate_endpoint():
    try:
        data = request.get_json()
        text = data.get('text', '')
        target_language = data.get('target_language', 'en')
        source_language = data.get('source_language', 'en')
        
        translated_text = translate_full_text(text, target_language, source_language)
        return jsonify({"translated_text": translated_text})
    except Exception as e:
        logger.error(f"Translation error: {str(e)}")
        return jsonify({"error": f"Translation service error: {str(e)}"}), 500

# Endpoint for translating user input to English for medical query processing
@app.route('/preprocess', methods=['POST'])
def preprocess_endpoint():
    try:
        data = request.get_json()
        text = data.get('text', '')
        source_language = data.get('source_language', 'en')
        
        # Remove the text requirement limit - allow empty text to be handled gracefully
        # Translate to English for medical keyword detection
        if source_language != 'en':
            translated_text = translate_text(text, 'en')
            return jsonify({
                "original_text": text,
                "processed_text": translated_text,
                "source_language": source_language
            })
        else:
            return jsonify({
                "original_text": text,
                "processed_text": text,
                "source_language": source_language
            })
    except Exception as e:
        logger.error(f"Preprocessing error: {str(e)}")
        return jsonify({"error": f"Preprocessing service error: {str(e)}"}), 500

# New endpoint for text-to-speech using Web Speech API directly
@app.route('/text-to-speech', methods=['POST'])
def text_to_speech():
    try:
        data = request.get_json()
        text = data.get('text', '')
        message_id = data.get('messageId', '')
        
        if not text:
            logger.warning("Text-to-speech request failed: No text provided")
            return jsonify({"error": "Text is required"}), 400
            
        # For Web Speech API, we return a JSON response with the text
        # The frontend will use the browser's Web Speech API to synthesize the audio
        # Modified to always use Heera voice for all languages
        response_data = {
            "text": text,
            "lang": "hi-IN",  # Always use Hindi language for Heera voice
            "voice": "Microsoft Heera"  # Always use Heera voice
        }
        
        # Return JSON response for Web Speech API handling in frontend
        return jsonify(response_data)
        
    except Exception as e:
        error_msg = f"Text-to-speech error: {str(e)}"
        logger.error(error_msg)
        return jsonify({"error": "Text-to-speech service error", "details": str(e)}), 500

# New endpoint for stopping speech (placeholder for future implementation)
@app.route('/stop-speech', methods=['POST'])
def stop_speech():
    try:
        data = request.get_json()
        message_id = data.get('messageId', '')
        
        # In a real implementation, this would stop the audio playback
        # For now, we'll just return success
        return jsonify({
            "success": True,
            "messageId": message_id,
            "status": "stopped"
        })
        
    except Exception as e:
        logger.error(f"Stop speech error: {str(e)}")
        return jsonify({"error": f"Stop speech service error: {str(e)}"}), 500

def search_indian_medicines_for_symptoms(symptoms, max_results=5):
    """
    Search for relevant Indian medicines based on symptoms.
    
    Args:
        symptoms (str): Symptom description to search for
        max_results (int): Maximum number of results to return
        
    Returns:
        list: List of relevant medicines
    """
    if not symptoms or not INDIAN_MEDICINES:
        return []
    
    # Convert symptoms to lowercase for matching
    symptoms_lower = symptoms.lower()
    
    # Keywords that might indicate the type of medicine needed with common dosages
    # Prioritize fever and cold medicines for better matching
    symptom_keywords = {
        'fever': ['paracetamol', 'ibuprofen', 'crocin', 'calpol', 'fever', 'temperature'],
        'cold': ['cold', 'nasal', 'decongestant', 'cough', 'runny nose', 'congestion'],
        'cough': ['cough', 'expectorant', 'syrup', 'guaifenesin', 'dextromethorphan', 'chest'],
        'headache': ['headache', 'pain', 'analgesic', 'paracetamol'],
        'stomach': ['stomach', 'digestion', 'antacid', 'gastric', 'pantoprazole', 'ranitidine'],
        'allergy': ['allergy', 'antihistamine', 'itch', 'loratadine', 'cetirizine'],
        'infection': ['antibiotic', 'infection', 'amoxicillin', 'azithromycin', 'cefixime'],
        'pain': ['pain', 'analgesic', 'ache', 'diclofenac', 'ibuprofen'],
        'diarrhea': ['diarrhea', 'loperamide', 'stomach', 'racecadotril'],
        'constipation': ['constipation', 'laxative', 'fiber', 'lactulose'],
        'hypertension': ['hypertension', 'blood pressure', 'amlodipine', 'telmisartan'],
        'diabetes': ['diabetes', 'blood sugar', 'metformin', 'glimepiride']
    }
    
    # Find relevant medicines
    relevant_medicines = []
    
    # Score each medicine based on symptom matching
    for medicine in INDIAN_MEDICINES:
        score = 0
        medicine_text = f"{medicine['name']} {medicine['short_composition1']} {medicine['short_composition2']}".lower()
        
        # Check for symptom keywords in medicine information
        for symptom_key, keywords in symptom_keywords.items():
            if symptom_key in symptoms_lower:
                for keyword in keywords:
                    if keyword in medicine_text:
                        score += 3  # Higher score for direct matches
        
        # Also check if symptom words appear in medicine information
        symptom_words = symptoms_lower.split()
        for word in symptom_words:
            if len(word) > 3 and word in medicine_text:
                score += 1
                
        # Add medicine if it has a relevant score
        if score > 0:
            relevant_medicines.append((medicine, score))
    
    # Sort by score and return top results
    relevant_medicines.sort(key=lambda x: x[1], reverse=True)
    return [medicine for medicine, score in relevant_medicines[:max_results]]

def get_contextual_medicine_suggestions(symptoms, relevant_medicines=None):
    """
    Get medicine suggestions based on symptoms for use in the AI prompt.
    
    Args:
        symptoms (str): Symptom description
        relevant_medicines (list, optional): Pre-fetched list of medicine dicts
        
    Returns:
        str: Formatted medicine suggestions with dosage examples
    """
    if not symptoms:
        return ""
    
    # Search for relevant medicines if not already fetched
    if relevant_medicines is None:
        relevant_medicines = search_indian_medicines_for_symptoms(symptoms, max_results=5)
    
    if not relevant_medicines:
        return ""
    
    # Format suggestions with dosage examples in a way that's easy for AI to incorporate
    suggestions = "EXAMPLE MEDICAL TREATMENT FORMAT:\n"
    suggestions += "Medical Treatment:\n"
    count = 1
    for medicine in relevant_medicines:
        # Determine dosage based on medicine type
        dosage = ""
        if 'syrup' in medicine['pack_size_label'].lower():
            dosage = "5ml to 10ml three times a day"
        elif 'tablet' in medicine['pack_size_label'].lower() or 'capsule' in medicine['pack_size_label'].lower():
            dosage = "1 tablet/capsule three times a day"
        elif 'injection' in medicine['pack_size_label'].lower():
            dosage = "as prescribed by doctor"
        elif 'cream' in medicine['pack_size_label'].lower() or 'gel' in medicine['pack_size_label'].lower():
            dosage = "apply to affected area three times a day"
        elif 'drop' in medicine['pack_size_label'].lower():
            dosage = "1-2 drops three times a day"
        elif 'inhaler' in medicine['pack_size_label'].lower():
            dosage = "1-2 puffs three times a day"
        else:
            dosage = "as directed by physician"
        
        # Get the primary use of the medicine based on its composition
        primary_use = ""
        composition = medicine['short_composition1'].lower()
        if 'paracetamol' in composition or 'acetaminophen' in composition:
            primary_use = "fever and pain relief"
        elif 'ibuprofen' in composition or 'diclofenac' in composition:
            primary_use = "anti-inflammatory and pain relief"
        elif 'azithromycin' in composition or 'amoxicillin' in composition:
            primary_use = "bacterial infection treatment"
        elif 'loratadine' in composition or 'cetirizine' in composition:
            primary_use = "allergy symptom relief"
        elif 'omeprazole' in composition or 'pantoprazole' in composition:
            primary_use = "acid reflux and stomach protection"
        elif 'levocetirizine' in composition:
            primary_use = "severe allergy and cold symptom relief"
        elif 'montelukast' in composition:
            primary_use = "asthma and allergy management"
        else:
            # Extract from medicine name if possible
            medicine_name = medicine['name'].lower()
            if 'cold' in medicine_name or 'flu' in medicine_name:
                primary_use = "cold and flu symptom relief"
            elif 'pain' in medicine_name or 'relief' in medicine_name:
                primary_use = "general pain relief"
            elif 'fever' in medicine_name:
                primary_use = "fever reduction"
            else:
                primary_use = "symptom relief"
        
        # Format the suggestion with explanation
        suggestions += f"- Take {medicine['name']} ({medicine['short_composition1']}) - {dosage} for 5-7 days for {primary_use} - {medicine['short_composition1']} works by targeting the underlying cause of your symptoms\n"
        count += 1
        if count > 5:
            break
    
    return suggestions

# Health check endpoint
@app.route('/health')
def health_check():
    """Health check endpoint exposing non-sensitive service readiness booleans."""
    return jsonify({
        "status": "ok",
        "gemini_available": gemini_available,
        "db_configured": neon_db.is_db_configured(),
        "auth_configured": is_auth_configured(),
    })

# Vercel requires the app to be exported as `app`
# Keep the if __name__ == '__main__' block for local testing
if __name__ == '__main__':
    app.run(debug=False, host='0.0.0.0', port=int(os.environ.get('PORT', 5000)))