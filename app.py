import os
import logging
import re
import json
import urllib.request
import urllib.parse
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

# Context window functions for variable collection
def initialize_user_context(user_id):
    """Initialize context for a new user"""
    chat_context[user_id] = {
        "chat_history": deque(maxlen=40),  # Keep last 40 messages for persistent current-chat memory
        "collected_variables": {},
        "last_consultation_profile": {},
        "last_medicines": [],
        "current_variable": None,
        "variables_collected": False
    }


def sync_client_memory(user_id, client_history=None, client_profile=None):
    """Hydrate backend chat_context from client-persisted memory if backend restarted or is behind."""
    if user_id not in chat_context:
        initialize_user_context(user_id)

    if isinstance(client_history, list) and len(chat_context[user_id]["chat_history"]) == 0:
        for item in client_history[-30:]:
            if isinstance(item, dict) and item.get("role") and item.get("content"):
                chat_context[user_id]["chat_history"].append({
                    "role": item["role"],
                    "message": str(item["content"])[:2000]
                })

    if isinstance(client_profile, dict) and client_profile:
        existing = chat_context[user_id].get("last_consultation_profile", {})
        merged = {**existing, **{k: v for k, v in client_profile.items() if v}}
        chat_context[user_id]["last_consultation_profile"] = merged


def get_conversation_memory_prompt(user_id):
    """Format recent conversation history and persistent patient profile for Gemini."""
    if user_id not in chat_context:
        return ""
    parts = []
    profile = chat_context[user_id].get("last_consultation_profile") or {}
    if profile:
        prof_lines = [f"- {k.replace('_', ' ').title()}: {v}" for k, v in profile.items() if v]
        if prof_lines:
            parts.append("Persistent Patient Profile in Current Chat:\n" + "\n".join(prof_lines))

    history = list(chat_context[user_id].get("chat_history", []))
    if history:
        recent = history[-12:]
        hist_lines = [f"{h['role'].upper()}: {h['message']}" for h in recent]
        parts.append("Recent Conversation Memory:\n" + "\n".join(hist_lines))

    return ("\n\n" + "\n\n".join(parts)) if parts else ""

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
    if user_id not in chat_context or not chat_context[user_id]["variables_collected"]:
        return ""
    
    variables = chat_context[user_id]["collected_variables"]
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
    """Preserve persistent profile for current chat while resetting per-form collection flags."""
    if user_id in chat_context:
        collected = chat_context[user_id].get("collected_variables", {})
        if collected:
            prev_profile = chat_context[user_id].get("last_consultation_profile", {})
            chat_context[user_id]["last_consultation_profile"] = {**prev_profile, **collected}
        chat_context[user_id]["collected_variables"] = {}
        chat_context[user_id]["current_variable"] = None
        chat_context[user_id]["variables_collected"] = False

def provide_medical_response(user_id, original_message, response_language, source_language):
    """Provide the final structured medical response after collecting all variables"""
    global gemini_model
    
    # Use the system prompt
    system_prompt = SYSTEM_PROMPT
    
    # Prepare the prompt with system context
    # Use the ORIGINAL message for the AI to maintain context in the user's language
    prompt = system_prompt.format(user_message=original_message)
    
    # Add patient information context
    patient_context = get_user_context_prompt(user_id)
    if patient_context:
        prompt += patient_context
    
    # Extract symptoms from the context to suggest relevant medicines
    symptoms_info = ""
    if user_id in chat_context and "collected_variables" in chat_context[user_id]:
        variables = chat_context[user_id]["collected_variables"]
        if "symptom_specifications" in variables and variables["symptom_specifications"]:
            symptoms_info = variables["symptom_specifications"]
        elif "more_details" in variables and variables["more_details"]:
            symptoms_info = variables["more_details"]
    
    # Add medicine suggestions to the prompt if symptoms are available
    if symptoms_info:
        medicine_suggestions = get_contextual_medicine_suggestions(symptoms_info)
        if medicine_suggestions:
            prompt += f"\n\n{medicine_suggestions}"
    
    # Add instruction about mode based on query type for a full-fledged AI bot
    prompt += "\n\nCRITICAL INSTRUCTIONS: User has medical concerns. You MUST follow the EXACT structured format from the system prompt with these specific requirements:"
    prompt += "\n1. General Treatment - 5 bullet points"
    prompt += "\n2. Medical Treatment - 5 bullet points"
    prompt += "\n3. Precautions - 3 bullet points" 
    prompt += "\n4. Reasons - 3 bullet points"
    prompt += "\n5. When to see doctor - 2 bullet points"
    prompt += "\n6. Acknowledgement and Conclusion - 1 section"
    prompt += "\nUse the EXACT section titles without any bracketed point counts (do NOT include '(5 points)', '(3 points)', or '(2 points)')."
    prompt += "\nUse bullet points with hyphens as shown in the example."
    # Add specific instruction to respond in the user's language
    prompt += f"\n\nIMPORTANT: Respond in the same language as the user's message: {original_message}"
    
    # Add specific instruction about suggesting Indian medicines with dosage when appropriate
    if symptoms_info:
        prompt += f"\n\nADDITIONAL INSTRUCTIONS: Based on the symptoms described ('{symptoms_info}'), when providing medical treatment recommendations in the 'Medical Treatment' section, provide 5 treatment points including relevant Indian medicines with specific dosage instructions (e.g., 'take three times a day', 'take twice daily'). Include the medicine name, manufacturer, key composition, dosage frequency, and duration when suggesting medicines. ALWAYS explain WHY each medicine is being suggested for specific symptoms. Always emphasize that these are suggestions and a doctor's consultation is necessary for proper diagnosis and prescription.\n\nEXAMPLE FORMAT:\nMedical Treatment:\n- Take [Medicine Name] by [Manufacturer] ([Composition]) - [Dosage Instructions] for [Duration] for [specific symptom relief] - [Explanation of why this medicine helps with these symptoms]\n- Take [Medicine Name] by [Manufacturer] ([Composition]) - [Dosage Instructions] for [Duration] for [specific symptom relief] - [Explanation of why this medicine helps with these symptoms]\n(Repeat for 5 points)"
    
    logger.info(f"Sending prompt to Gemini: {prompt[:100]}...")  # Log first 100 chars
    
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
    prompt += "\n5. When to see doctor - 2 bullet points"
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
    """Load sliding-window messages and patient profile from Neon after serverless cold starts."""
    if not (clerk_user_id and conversation_id and neon_db.is_db_configured()):
        return None
    try:
        db_ctx = neon_db.get_recent_messages_for_context(clerk_user_id, conversation_id, limit=16)
        if not db_ctx:
            return None
        if context_key not in chat_context:
            initialize_user_context(context_key)
        if len(chat_context[context_key]["chat_history"]) == 0 and db_ctx.get("messages"):
            for item in db_ctx["messages"]:
                chat_context[context_key]["chat_history"].append({
                    "role": item["role"],
                    "message": str(item["content"])[:2000],
                })
        if db_ctx.get("patient_profile"):
            existing = chat_context[context_key].get("last_consultation_profile", {})
            chat_context[context_key]["last_consultation_profile"] = {
                **db_ctx["patient_profile"],
                **existing,
            }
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
    """Stream the medical response as NDJSON chunks with status updates."""
    prompt, medicine_names, medicine_safety = _build_medical_prompt(user_id, original_message)

    def generate():
        if medicine_names or medicine_safety:
            yield json.dumps({"event": "medicines", "medicines": medicine_names, "medicine_safety": medicine_safety}) + "\n"
        yield json.dumps({"event": "status", "label": "Thinking through your symptoms..."}) + "\n"
        yield json.dumps({"event": "status", "label": "Cross-checking allergies & medical history..."}) + "\n"
        yield json.dumps({"event": "status", "label": "Brainstorming safe Indian medicines & care plan..."}) + "\n"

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
        conversation = neon_db.create_conversation(
            clerk_user_id,
            title=title,
            patient_profile=patient_profile,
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

        sync_client_memory(user_id, client_history, client_profile)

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

        def _attach_persistence_meta(payload, assistant_msg_id=None, user_msg_id=None):
            if conversation_id:
                payload["conversation_id"] = conversation_id
            if conversation_title:
                payload["title"] = conversation_title
            if assistant_msg_id:
                payload["message_id"] = assistant_msg_id
            if user_msg_id:
                payload["user_message_id"] = user_msg_id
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

            chat_context[user_id]["variables_collected"] = True

            original_symptom = data.get('original_symptom', '') or user_message
            if original_symptom:
                add_to_chat_history(user_id, "user", original_symptom)

            if persist_enabled and conversation_id:
                try:
                    neon_db.update_conversation(
                        clerk_user_id,
                        conversation_id,
                        patient_profile=form_data,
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
            }, assistant_msg_id=assistant_msg_id))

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

        # Check if this is a medical query
        if is_medical_query(processed_message):
            extracted_variables = extract_variables_with_gemini(user_id, processed_message)
            if extracted_variables:
                for variable, value in extracted_variables.items():
                    collect_variable(user_id, variable, value)

            if user_id not in chat_context:
                initialize_user_context(user_id)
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
                        }, assistant_msg_id=assistant_msg_id, user_msg_id=saved_user_msg_id))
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
                    }, assistant_msg_id=assistant_msg_id, user_msg_id=saved_user_msg_id))
                return medical_resp
        else:
            # Follow-up or general query: use persistent consultation memory in this chat
            has_memory = (
                user_id in chat_context
                and (
                    bool(chat_context[user_id].get("last_consultation_profile"))
                    or len(chat_context[user_id].get("chat_history", [])) > 1
                )
            )
            if has_memory and gemini_model is not None:
                try:
                    memory_ctx = get_conversation_memory_prompt(user_id)
                    followup_prompt = (
                        "You are Dr. Vaani, a helpful and precise AI medical assistant. "
                        "Answer the user's follow-up question using the persistent patient profile and conversation memory below. "
                        "Keep your response clear, concise, and medically safe.\n"
                        f"{memory_ctx}\n\n"
                        f"User follow-up: {original_message}"
                    )
                    generate_content = getattr(gemini_model, 'generate_content')
                    resp = generate_content(followup_prompt)
                    followup_reply = clean_response(resp.text if hasattr(resp, 'text') else str(resp))
                except Exception as followup_err:
                    logger.warning(f"Follow-up Gemini error: {followup_err}")
                    followup_reply = "I'm here to help with medical concerns. If you have any health-related questions, feel free to ask!"
            else:
                followup_reply = "I'm here to help with medical concerns. If you have any health-related questions, feel free to ask!"

            add_to_chat_history(user_id, "assistant", followup_reply)
            if response_language != 'en':
                followup_reply = translate_full_text(followup_reply, response_language)
            assistant_msg_id = _save_assistant_reply(
                followup_reply,
                metadata={"currentLanguage": response_language},
            )
            if structured:
                return jsonify(_attach_persistence_meta(
                    {"type": "text", "content": followup_reply},
                    assistant_msg_id=assistant_msg_id,
                    user_msg_id=saved_user_msg_id,
                ))
            return Response(followup_reply, mimetype='text/plain')

    except Exception as e:
        logger.error(f"Error in chat endpoint: {str(e)}")
        return jsonify({"error": f"Chat service error: {str(e)}"}), 500

def _find_generic_equivalents(compositions, brand_name="", printed_price=None, allergies="", chronic_diseases="", max_results=6):
    """Find cheaper generic/Jan Aushadhi equivalents from INDIAN_MEDICINES matching active salts."""
    salt_tokens = []
    for comp in (compositions or []):
        base = re.sub(r'\(.*?\)', '', str(comp)).strip().lower()
        # Split multi-salt strings on + or /
        for part in re.split(r'[+/&,]', base):
            token = part.strip()
            if len(token) >= 3:
                salt_tokens.append(token)

    if not salt_tokens and brand_name:
        # Try finding the brand in INDIAN_MEDICINES to get its composition
        brand_lower = brand_name.strip().lower()
        for med in INDIAN_MEDICINES:
            if brand_lower in (med.get("name") or "").lower():
                for c_key in ("short_composition1", "short_composition2"):
                    c_val = re.sub(r'\(.*?\)', '', str(med.get(c_key) or "")).strip().lower()
                    if len(c_val) >= 3:
                        salt_tokens.append(c_val)
                if printed_price is None and med.get("price(₹)"):
                    try:
                        printed_price = float(med["price(₹)"])
                    except (TypeError, ValueError):
                        pass
                break

    matches = []
    if salt_tokens and INDIAN_MEDICINES:
        for med in INDIAN_MEDICINES:
            if str(med.get("Is_discontinued", "FALSE")).upper() == "TRUE":
                continue
            comp_str = f"{med.get('short_composition1', '')} {med.get('short_composition2', '')}".lower()
            matched_count = sum(1 for tok in salt_tokens if tok in comp_str)
            if matched_count == len(salt_tokens) or (len(salt_tokens) > 1 and matched_count >= 1):
                try:
                    price = float(med.get("price(₹)") or 0)
                except (TypeError, ValueError):
                    price = 0
                if price > 0:
                    matches.append((med, matched_count, price))

    # Prioritize exact multi-salt matches, then lowest price
    matches.sort(key=lambda x: (-x[1], x[2]))
    top_meds = [m[0] for m in matches[:max_results]]

    # Determine reference price for ₹ savings calculation
    ref_price = printed_price
    if ref_price is None and matches:
        # Use highest priced matching brand as reference if strip didn't print MRP
        ref_price = max(m[2] for m in matches[:25])

    safety_list = check_medicine_conflicts(top_meds, allergies, chronic_diseases)
    equivalents = []
    for med, safety in zip(top_meds, safety_list):
        try:
            price = float(med.get("price(₹)") or 0)
        except (TypeError, ValueError):
            price = 0
        savings_rs = round(max(0.0, (ref_price or 0) - price), 2) if ref_price else 0.0
        savings_pct = round((savings_rs / ref_price) * 100) if ref_price and ref_price > 0 and savings_rs > 0 else 0
        equivalents.append({
            "name": med.get("name", ""),
            "manufacturer": med.get("manufacturer_name", ""),
            "pack_size": med.get("pack_size_label", ""),
            "composition": safety["composition"],
            "price": price,
            "savings_rs": savings_rs,
            "savings_pct": savings_pct,
            "safety": safety,
        })

    return equivalents, ref_price


@app.route('/scan-medicine', methods=['POST'])
def scan_medicine():
    """Scan a medicine strip/prescription image (or text query) and return composition, cheaper generics, and conflict warnings."""
    try:
        import base64

        image_bytes = None
        mime_type = "image/jpeg"
        allergies = ""
        chronic_diseases = ""
        text_query = ""

        if request.content_type and "multipart/form-data" in request.content_type:
            file = request.files.get("image")
            if file:
                image_bytes = file.read()
                mime_type = file.mimetype or "image/jpeg"
            allergies = request.form.get("allergies", "")
            chronic_diseases = request.form.get("chronic_diseases", "")
            text_query = request.form.get("query", "")
        else:
            data = request.get_json() or {}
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

        if not image_bytes and not text_query:
            return jsonify({"error": "Please upload a medicine strip image or enter a medicine name."}), 400

        extracted = {
            "brand_name": text_query.strip(),
            "compositions": [text_query.strip()] if text_query.strip() else [],
            "dosage_form": "",
            "manufacturer": "",
            "printed_price": None,
        }

        if image_bytes:
            if gemini_model is None:
                return jsonify({"error": "Vision model is currently unavailable. Please enter the medicine name as text instead."}), 503

            vision_prompt = (
                "You are a clinical pharmacist OCR assistant. Inspect this medicine strip, box, or prescription image and extract:\n"
                "1. brand_name (string)\n"
                "2. compositions (array of active salt strings with strengths, e.g. [\"Paracetamol (650mg)\"])\n"
                "3. dosage_form (e.g. Tablet, Syrup, Capsule)\n"
                "4. manufacturer (string or empty)\n"
                "5. printed_price (number in INR if MRP is visible, otherwise null)\n\n"
                "Return ONLY valid JSON with these exact keys and no markdown fences."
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
                extracted["brand_name"] = parsed.get("brand_name") or ""
                extracted["compositions"] = parsed.get("compositions") or []
                extracted["dosage_form"] = parsed.get("dosage_form") or ""
                extracted["manufacturer"] = parsed.get("manufacturer") or ""
                try:
                    extracted["printed_price"] = float(parsed["printed_price"]) if parsed.get("printed_price") is not None else None
                except (TypeError, ValueError):
                    extracted["printed_price"] = None

        equivalents, ref_price = _find_generic_equivalents(
            extracted["compositions"],
            brand_name=extracted["brand_name"],
            printed_price=extracted["printed_price"],
            allergies=allergies,
            chronic_diseases=chronic_diseases,
        )

        # Conflict check for the scanned medicine itself
        scanned_med_dict = [{
            "name": extracted["brand_name"] or "Scanned Medicine",
            "short_composition1": extracted["compositions"][0] if len(extracted["compositions"]) > 0 else "",
            "short_composition2": extracted["compositions"][1] if len(extracted["compositions"]) > 1 else "",
            "manufacturer_name": extracted["manufacturer"],
            "price(₹)": extracted["printed_price"] or ref_price,
        }]
        scanned_safety = check_medicine_conflicts(scanned_med_dict, allergies, chronic_diseases)

        return jsonify({
            "scanned": extracted,
            "reference_price": ref_price,
            "scanned_safety": scanned_safety[0] if scanned_safety else None,
            "equivalents": equivalents,
        })
    except Exception as e:
        logger.error(f"Error in /scan-medicine: {str(e)}")
        return jsonify({"error": f"Failed to scan medicine: {str(e)}"}), 500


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