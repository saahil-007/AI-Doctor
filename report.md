# AI Doctor: Technical Architecture & Engineering Report
## Full-Stack Multimodal Clinical Assistant, Generic Medicine Verification & Triage System

**Last Updated:** December 2026  
**Author:** Sahil G.  
**Deployment Target:** Vercel Serverless (Python Flask API + React/Vite SPA)  
**Database & Identity:** Neon Serverless PostgreSQL + Clerk RS256 JWT Auth (+ Zero-Signup Guest Mode)

---

## 1. Executive Summary

**AI Doctor** is a full-stack consumer health-tech web application designed to bridge the gap between everyday symptom questions, affordable medication access, and timely in-person clinical care. Unlike single-turn medical chatbots that lose context or return ungrounded advice, AI Doctor combines:

1. **Structured Clinical Consultations ("Dr. Vaani")** with NDJSON streaming, interactive patient intake, and a **3-tier chat-specific persistent memory** layer that survives serverless cold starts.
2. **Semantic Topic Separation**, distinguishing related clinical follow-ups and linked new symptoms from unrelated side questions—keeping active medical threads uncluttered with one-tap **"Move to New Chat"**.
3. **Dedicated Responsive Medicine Strip Scanner (`/scanner`)**, using **Gemini 2.5 Flash Vision** and strict exact-salt matching against an Indian medicines catalog and Jan Aushadhi (PMBJP) generics to surface cheaper bioequivalent alternatives and flag patient allergy conflicts.
4. **In-Chat Visual Wound, Burn & Symptom Triage (`/analyze-visual`)**, delivering structured visual observations, immediate safe first aid, critical *"What NOT to Do"* warnings, and automatic emergency escalation for high-risk cases such as diabetic foot injuries.
5. **Live Regional Care Routing (`/helplines`)**, verifying region-specific emergency and telehealth helpline numbers and generating one-click Google Maps redirects to nearby specialists and Jan Aushadhi pharmacies.

*(Note: Multi-model **Arena Mode** (`/arena`) is currently marked as **In Further Development** while single-model clinical accuracy, multimodal vision, and safety workflows remain the primary production focus.)*

---

## 2. System Architecture

AI Doctor uses a decoupled serverless architecture optimized for zero-maintenance Vercel hosting while supporting full local development.

```mermaid
flowchart LR
    Client["React 18 + TypeScript SPA<br/>(Mobile & Desktop Responsive)"]

    subgraph Vercel["Vercel Edge & Serverless"]
        Static["Static SPA Bundle<br/>(frontend/dist)"]
        WSGI["WSGI Adapter<br/>(api/index.py)"]
        Flask["Flask Core API<br/>(app.py)"]
    end

    subgraph Persistence["Auth & Persistence"]
        Clerk["Clerk JWKS (RS256)"]
        Neon[("Neon PostgreSQL<br/>(conversations, messages)")]
        Local["Browser localStorage<br/>(Guest Mode & Family Locker)"]
    end

    subgraph AI_Services["AI, Data & Geo Grounding"]
        Gemini["Google Gemini 2.5 Flash<br/>(Text · Vision · Search)"]
        Catalog["Indian Medicines Catalog<br/>(data/indian_medicines.json)"]
        Geo["Nominatim Reverse Geo<br/>& Google Maps Deep Links"]
    end

    Client <--> Static
    Client <--> Local
    Client -- "HTTPS + Optional Bearer JWT" --> WSGI
    WSGI --> Flask
    Flask --> Clerk
    Flask --> Neon
    Flask --> Gemini
    Flask --> Catalog
    Flask --> Geo
```

### Key Architectural Decisions
- **Vercel-Native WSGI Prefix Adapter (`api/index.py`)**: Wraps the Flask `app` with `StripApiPrefix` so `/api/*` requests from the React client map seamlessly to Flask routes (`/chat`, `/scan-medicine`, `/analyze-visual`, `/helplines`, `/conversations`, `/translate`) without duplicating route definitions between local Vite dev proxy and Vercel production.
- **Zero-Friction Guest Mode + Optional Cloud Sync**: Users can skip sign-up completely and retain full multi-chat history, rolling memory summaries, Family Locker profiles, and scan history locally in `localStorage`. Signing in with Clerk upgrades persistence seamlessly to Neon PostgreSQL with ownership-scoped SQL queries (`WHERE user_id = %s`).

---

## 3. Core Engineering Subsystems

### 3.1 Persistent 3-Tier Chat Memory (`app.py`, `db.py`, `guestChatStore.ts`)
Serverless functions are stateless across cold starts. To prevent the assistant from forgetting earlier patient facts or re-asking demographics, each chat thread maintains three synchronized memory layers:

1. **Pinned Patient Profile (`patient_profile` JSONB)**: Stores age, gender, allergies, chronic conditions, and recent medical history, automatically hydrated from Neon (or client payload in Guest Mode) and carried forward unless the user explicitly asks about a different family member.
2. **Rolling Clinical Memory Summary (`summary` TEXT)**: Periodically compressed by Gemini 2.5 Flash (with a deterministic fallback) after structured consultations, visual assessments, and every four turns—preserving symptom timelines, scanned strips, visual findings, and prior guidance.
3. **Sliding Turn Window + Attached Artifacts**: Maintains up to 16 recent conversation turns alongside thread-scoped `scanned_medicines` and `visual_assessments` records so follow-up questions always reference prior strips or wound evaluations accurately.

### 3.2 Semantic Topic Routing & Clutter Prevention (`_classify_topic_relation`)
In real medical chats, users often ask an unrelated question mid-consultation (e.g., asking about dandruff inside a burned-foot thread). On established threads, `/chat` classifies incoming messages into three categories:

| Classification | Behavior | UX Presentation |
| :--- | :--- | :--- |
| **`related_followup`** | Answered seamlessly with full thread memory. | Standard continuation. |
| **`related_new_symptom`** | Kept in-thread and explicitly linked clinically to the ongoing condition (e.g., fever developing after a foot burn). | Subtle clinical-link indicator above the response. |
| **`unrelated_topic`** | Answered cleanly using core safety demographics only—**without** mixing prior symptoms/medicines or polluting the main thread's rolling summary. | Clean **Separate Topic** divider with a one-tap **"Move to New Chat"** action that seeds a new thread (Neon or Guest Mode) and removes clutter from the original thread. |

### 3.3 Dedicated Medicine Strip Scanner (`/scanner` & `/scan-medicine`)
Moved to a standalone, fully responsive page (`Scanner.tsx`) featuring a 2-column desktop workspace and thumb-friendly mobile capture layout:

- **Client-Side Image Optimization (`imageUtils.ts`)**: Resizes and JPEG-compresses photos client-side before upload so mobile captures stay fast and under the 4 MB server payload guard.
- **High-Precision Vision OCR + Structured Extraction**: Gemini 2.5 Flash Vision extracts brand name, exact active salts with strengths (mg/mcg), dosage form, release type (`SR`/`XR`/`DT`), manufacturer, pack size, MRP, therapeutic use, and balanced usage notes.
- **Strict Same-Salt Matching (`_find_generic_equivalents`)**: Normalizes salt spellings (e.g., *Amoxycillin/Amoxicillin*, *Paracetamol/Acetaminophen*) and enforces an **exact active-salt set match**—never suggesting a different drug class—prioritizing exact strength matches, **Jan Aushadhi (PMBJP)** generics, and lower-priced verified catalog/market alternatives with honest ₹ and `%` savings.
- **Fair Bioequivalence & Allergy Screening**: Replaces alarmist generic warnings with clear bioequivalence guidance (confirm matching mg strength and release type with the pharmacist) while flagging genuine conflicts against the user's active **Family Health Locker** allergy/chronic-condition profile.

### 3.4 Visual Wound, Burn & Symptom Triage (`/analyze-visual` & `VisualAssessmentCard.tsx`)
Allows users to attach photos of visible injuries or symptoms directly inside Chat:

- **Structured Triage Schema**: Classifies visible category (`wound_or_burn`, `skin_condition`, `swelling_or_injury`, `eye_or_oral`, `medicine_strip`), urgency tier (`emergency`, `urgent_doctor`, `routine_care`), objective visual observations, non-diagnostic possibilities, step-by-step safe first aid, critical **"What NOT to Do"** warnings (e.g., avoiding ice, toothpaste, or butter on burns), and ER red flags.
- **Deterministic High-Risk Escalation Guardrail**: In addition to model reasoning, backend safety logic automatically escalates `urgency_level` to `"emergency"` and injects a prominent **Diabetic Foot Alert** whenever diabetes is present in the patient profile or note alongside a foot/toe/burn/wound/ulcer image.
- **Honest Clinical Vision Limitation Disclosure**: Every visual assessment explicitly communicates that 2D smartphone RGB images capture only surface appearance and cannot measure subsurface burn depth, deep-tissue infection, or microvascular perfusion (especially across diverse Fitzpatrick skin tones), reinforcing in-person examination.
- **Cross-Feature Routing**: If a user uploads a medicine strip inside Chat, the card cleanly directs them via one click to the dedicated `/scanner` page.

### 3.5 Live Region-Specific Helplines & Care Routing (`/helplines` & `regionHelplines.ts`)
- **Multi-Source Region Resolution**: Resolves location in priority order: explicit GPS coordinates (via OpenStreetMap Nominatim reverse-geocoding), Vercel Edge geo headers (`X-Vercel-IP-Country`, `Region`, `City`), IP geolocation fallback, and curated national defaults (`IN`, `US`, `GB`, `CA`, `AU`, `AE`, `SG`).
- **Live Verification & Caching**: Uses Gemini Google Search grounding (cached with a 6-hour TTL) to capture state/city helplines alongside national emergency and telehealth numbers (e.g., India `112`, `108`, `104`, Tele-MANAS `14416`, eSanjeevani).
- **One-Click Actionable Redirects**: Renders clickable `tel:` dial links and specialist-targeted Google Maps links (`buildNearbyDoctorUrl`, `buildNearbyPharmacyUrl`) tailored to the detected clinical specialty (e.g., *emergency room burn wound care hospital*, *dermatologist*, *podiatrist*, or *Jan Aushadhi Kendra*).

---

## 4. Database Schema & Security

### PostgreSQL Schema (`schema.sql`)
- **`conversations`**: `id (UUID PK)`, `user_id (TEXT)`, `title (TEXT)`, `patient_profile (JSONB)`, `summary (TEXT)`, `is_pinned (BOOLEAN)`, `created_at`, `updated_at`, indexed on `(user_id, is_pinned DESC, updated_at DESC)`.
- **`messages`**: `id (UUID PK)`, `conversation_id (UUID FK CASCADE)`, `user_id (TEXT)`, `role ('user' | 'assistant')`, `content (TEXT)`, `metadata (JSONB)`, `created_at`, indexed on `(conversation_id, created_at ASC)`.

### Security & Safety Controls
- **Cryptographic Auth (`auth.py`)**: Verifies Clerk session JWTs using RS256 against Clerk's JWKS endpoint with issuer, signature, expiration, and optional authorized-party (`azp`) checks.
- **Strict Tenant Isolation**: Every SQL read, update, and delete scopes by authenticated `user_id` and validates UUID format before querying.
- **Parameterized Queries & Upload Limits**: All `psycopg2` queries use parameterized bindings (`%s`); vision endpoints validate allowed image MIME types and enforce a 4 MB decoded payload cap.
- **CORS Discipline**: Origin allowlist configured via `ALLOWED_ORIGINS` (defaulting to local dev origins; same-origin on Vercel production) rather than wildcard credentials.

---

## 5. Localization, Accessibility & UX Design

- **Multilingual Support**: Full-text translation for **English, Hindi (हिंदी), and Marathi (मराठी)** via Gemini full-context translation (`translate_full_text`) with automatic MyMemory fallback (`translate.py`), cached per message in Neon metadata to avoid redundant API calls.
- **Voice Interface**: Browser Web Speech API integration for hands-free Speech-to-Text input and Text-to-Speech playback.
- **Responsive Mobile-First Engineering**: Adaptive layouts across smartphone (375px–430px) and desktop viewports, compact mobile top bars, `>= 44px` touch targets, safe-area inset handling (`pb-safe`), and dual light/dark theme contrast.

---

## 6. Known Limitations & Future Roadmap

### Current Engineering Boundaries
- **Smartphone RGB Optical Limits**: Commodity phone cameras cannot measure subsurface burn depth, deep-tissue infection, or microvascular blood flow, and melanin variation affects surface erythema visibility—visual triage is strictly decision-support, never a standalone diagnosis.
- **Packaging vs. Chemical Potency**: Strip OCR verifies printed brand/salt text and matches cheaper bioequivalent generics, but no smartphone camera can non-destructively verify internal chemical potency inside sealed aluminum foil blisters.

### Roadmap
1. **Model Arena Completion (`/arena`)**: Finish multi-model medical comparison and structured scoring workflows once secondary provider keys and evaluation rubrics are finalized.
2. **CDSCO / State FDA NSQ Recall Lookup**: Extract batch numbers during `/scanner` OCR and cross-check them in real time against public "Not of Standard Quality" regulatory recall alerts.
3. **Lab Report & Prescription OCR**: Extend the vision pipeline to summarize structured lab panels (CBC, HbA1c, lipid profile) with trend tracking across saved Family Locker profiles.

---

## 7. Medical & Ethical Disclaimer

AI Doctor is an educational and clinical-triage assistance system. It does not provide definitive medical diagnoses or replace licensed physicians, pharmacists, or emergency medical services. All emergency flags, dosage discussions, and generic switches should be confirmed with a qualified healthcare professional.
