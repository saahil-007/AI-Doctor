# AI Doctor — Multimodal Clinical AI Assistant & Generic Medicine Platform

![Landing Page](./screenshots/landing.png)

**AI Doctor** is a full-stack, mobile-first healthcare web application built with **React (TypeScript)** and **Python (Flask)** and deployed natively on **Vercel**. Powered by **Google Gemini 2.5 Flash (Text & Vision)**, **Neon PostgreSQL**, and **Clerk Auth** (with full zero-signup **Guest Mode**), the platform provides structured primary-care consultations, visual wound/burn/symptom triage, exact same-salt generic medicine price comparisons, and live region-specific emergency helplines.

---

## Key Features

- **Structured Clinical Consultation ("Dr. Vaani")**: Guides patients through an interactive clinical intake (age, gender, symptom duration, allergies, chronic conditions, and medical history) and streams structured advice in real time (NDJSON streaming) covering General Treatment, Medical Treatment (composition-focused), Precautions, Possible Reasons, and Emergency Escalation triggers.
- **Persistent Chat-Specific Memory**: Prevents context loss ("goldfishing") across serverless requests using a 3-tier per-thread memory architecture—rolling clinical summary, pinned patient profile, and sliding conversation history—persisted in **Neon PostgreSQL** for signed-in users and `localStorage` for Guest Mode users.
- **Related vs. Unrelated Topic Separation**: Automatically detects whether a new question in an active chat is a related follow-up, a clinically linked new symptom, or an unrelated side topic. Unrelated queries are answered cleanly without polluting the main consultation's memory and display a one-tap **"Move to New Chat"** button.
- **Dedicated Responsive Medicine Strip Scanner (`/scanner`)**: Standalone desktop & mobile page powered by **Gemini 2.5 Flash Vision** (supporting camera snap, gallery upload, drag-and-drop, clipboard paste, and brand/salt search). Extracts exact active salts and strength, screens for allergy/condition conflicts against the user's **Family Health Locker**, compares cheaper exact same-salt **Jan Aushadhi (PMBJP)** and market generics with transparent ₹ savings, and offers a one-tap handoff to discuss the strip with Dr. Vaani in Chat.
- **In-Chat Visual Wound, Burn & Symptom Triage**: Patients can attach photos of visible injuries or symptoms (e.g., deep foot burns, open wounds, rashes, swelling, insect bites) directly in Chat for structured visual triage—showing urgency level, visible observations, immediate safe first aid, critical **"What NOT to Do"** safety rules, automated high-risk **Diabetic Foot** emergency escalation, and specialist-targeted nearby doctor links.
- **Live Region-Specific Helplines & One-Click Doctor Redirect**: Automatically detects user region (browser geolocation via OpenStreetMap Nominatim, Vercel Edge geo headers, or IP fallback) and verifies local emergency & telehealth numbers (with clickable `tel:` dial links), alongside one-click Google Maps redirects to **"Consult a Real Doctor Nearby"** and **"Find Nearest Jan Aushadhi / Pharmacy"**.
- **Family Health Locker**: Save multiple family member profiles (age, gender, allergies, chronic conditions) locally for 1-tap intake prefill and automatic medicine conflict screening.
- **Multilingual & Voice-Accessible**: Instant full-response translation across **English, Hindi (हिंदी), and Marathi (मराठी)** with browser Speech-to-Text (STT) and Text-to-Speech (TTS).
- **Zero-Friction Access (Clerk Auth + Guest Mode)**: Optional cloud sync across devices via Clerk RS256 JWT verification + Neon PostgreSQL, or instant full-featured usage without creating an account.
- **Model Arena (`/arena`) — *In Further Development***: Multi-model side-by-side medical benchmarking interface currently undergoing further development.

---

## Tech Stack

### Frontend (`/frontend`)
- **Framework**: React 18, TypeScript, Vite 5
- **Styling & UI**: Tailwind CSS, Radix UI (`shadcn/ui`), Lucide Icons, Framer Motion
- **3D Visuals**: Spline Runtime (Landing Hero)
- **Auth & State**: `@clerk/clerk-react`, `@tanstack/react-query`, Local Guest Store & Family Locker

### Backend (`/app.py`, `/api/index.py`, `/db.py`, `/auth.py`, `/translate.py`)
- **Framework**: Python 3 + Flask 3.1 (WSGI entry wrapped for Vercel Serverless Functions)
- **AI Engine**: Google Generative AI (`gemini-2.5-flash` for text, vision OCR, visual triage, and Google Search grounding)
- **Database**: Neon Serverless PostgreSQL (`psycopg2-binary`, JSONB metadata & profiles, `schema.sql`)
- **Authentication**: Clerk RS256 JWKS JWT verification (`PyJWT[crypto]`)
- **Data & Localization**: Indian Medicines Composition Catalog (`data/indian_medicines.json`), Medical Keyword/Phrase Datasets, Gemini & MyMemory Translation fallback, OpenStreetMap Nominatim Reverse Geocoding
- **Deployment**: Vercel (`vercel.json` routing `/api/*` → `/api/index.py` and SPA routes → `frontend/dist`)

---

## System Architecture

```mermaid
flowchart TD

subgraph group_frontend_app["React + TypeScript Frontend (Vite)"]
  node_app_routing["App Router<br/>[App.tsx]"]
  node_landing_page["3D Landing Page<br/>[Index.tsx]"]
  node_chat_page["AI Doctor Chat<br/>[Chat.tsx]"]
  node_scanner_page["Dedicated Strip Scanner<br/>[Scanner.tsx]"]
  node_arena_page["Model Arena (In Dev)<br/>[Arena.tsx]"]
  node_chat_api["Chat API & Guest Store<br/>[chatApi.ts / guestChatStore.ts]"]
end

subgraph group_clinical_ui["Clinical & Safety UI Components"]
  node_intake_form["Patient Intake Form<br/>[PatientDetailsForm.tsx]"]
  node_visual_card["Visual Triage Card<br/>[VisualAssessmentCard.tsx]"]
  node_scan_card["Generic Match Card<br/>[MedicineScanCard.tsx]"]
  node_red_flag["Red Flag & Helplines<br/>[RedFlagEscalationCard.tsx]"]
  node_family_locker["Family Health Locker<br/>[familyLocker.ts]"]
  node_region_lib["Region Helplines & Maps<br/>[regionHelplines.ts]"]
end

subgraph group_backend["Flask Serverless Backend (Vercel)"]
  node_vercel_entry["Vercel WSGI Entry<br/>[api/index.py]"]
  node_flask_app["Flask Core API<br/>[app.py]"]
  node_auth_service["Clerk RS256 JWT Auth<br/>[auth.py]"]
  node_db_layer["Neon Postgres Layer<br/>[db.py / schema.sql]"]
  node_translation["Translation Module<br/>[translate.py]"]
  node_med_data["Indian Medicines & Triage Data<br/>[data/*.json]"]
end

node_user(("Patient User"))
node_neon[("Neon PostgreSQL")]
node_clerk["Clerk JWKS Identity"]
node_gemini["Gemini 2.5 Flash<br/>(Text · Vision · Search)"]
node_geo["Nominatim & Google Maps"]

node_user --> node_app_routing
node_app_routing --> node_landing_page
node_app_routing --> node_chat_page
node_app_routing --> node_scanner_page
node_app_routing --> node_arena_page

node_chat_page --> node_intake_form
node_chat_page --> node_visual_card
node_chat_page --> node_red_flag
node_chat_page --> node_chat_api
node_scanner_page --> node_scan_card
node_scanner_page --> node_family_locker
node_intake_form --> node_family_locker
node_red_flag --> node_region_lib
node_visual_card --> node_region_lib
node_scan_card --> node_region_lib

node_chat_api --> node_vercel_entry
node_scanner_page --> node_vercel_entry
node_region_lib --> node_vercel_entry
node_vercel_entry --> node_flask_app

node_flask_app --> node_auth_service
node_flask_app --> node_db_layer
node_flask_app --> node_translation
node_flask_app --> node_med_data
node_flask_app --> node_gemini
node_flask_app --> node_geo
node_auth_service --> node_clerk
node_db_layer --> node_neon
```

---

## Core API Endpoints

| Endpoint | Method | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `/api/chat` | `POST` | Optional Clerk JWT | Structured consultation (NDJSON stream), 3-tier chat memory, semantic topic-shift classification, and follow-up Q&A |
| `/api/scan-medicine` | `POST` | Optional Clerk JWT | Gemini 2.5 Flash Vision strip OCR + exact same-salt Jan Aushadhi & generic price comparison + allergy screening |
| `/api/analyze-visual` | `POST` | Optional Clerk JWT | Clinical visual triage for wounds, burns, rashes, and injuries with diabetic-foot & emergency escalation |
| `/api/helplines` | `GET` / `POST` | Public | Region detection (Nominatim / Vercel Geo / IP) + verified emergency/telehealth numbers & nearby Maps URLs |
| `/api/conversations` | `GET` / `POST` | Clerk JWT | List, search, or create persistent cloud conversation threads (supports seeding spun-off topic chats) |
| `/api/conversations/:id` | `GET` / `PATCH` / `DELETE` | Clerk JWT | Fetch full thread history, rename/pin/update patient profile, or delete conversation |
| `/api/conversations/:id/messages/:msgId` | `PATCH` | Clerk JWT | Persist cached message translations or submitted intake form state |
| `/api/translate` | `POST` | Public | Full-text translation across English, Hindi, and Marathi |

---

## Local Development & Deployment

### Prerequisites
- **Python 3.11+** and **Node.js 18+**
- Required API key: `GOOGLE_API_KEY` (Google Gemini API)
- Optional (for cloud chat sync; app works fully in Guest Mode without them): `DATABASE_URL` (Neon PostgreSQL) and Clerk keys (`CLERK_PUBLISHABLE_KEY`, `VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_JWKS_URL`, `CLERK_ISSUER`)

### Setup

1. **Clone & Install Python Dependencies**
   ```bash
   git clone https://github.com/saahil-007/ai-doctor.git
   cd ai-doctor
   python -m venv venv
   source venv/bin/activate  # Windows: .\venv\Scripts\activate
   pip install -r requirements.txt
   ```

2. **Install Frontend Dependencies**
   ```bash
   npm --prefix frontend install
   ```

3. **Configure Environment Variables**
   Copy `.env.example` to `.env` and fill in your keys:
   ```env
   GOOGLE_API_KEY=your_gemini_api_key
   DATABASE_URL=postgresql://user:pass@ep-xxx.neon.tech/neondb?sslmode=require
   CLERK_PUBLISHABLE_KEY=pk_test_...
   CLERK_JWKS_URL=https://your-clerk-domain/.well-known/jwks.json
   CLERK_ISSUER=https://your-clerk-domain
   ```
   For frontend Clerk auth, set `VITE_CLERK_PUBLISHABLE_KEY` in `frontend/.env` (or in Vercel Project Environment Variables).

4. **Run Locally**
   - Backend (port 5000): `python app.py`
   - Frontend (port 3000): `npm run dev`

5. **Deploy on Vercel**
   Push to GitHub and import into Vercel. `vercel.json` automatically installs and builds `frontend/` (`frontend/dist`) and mounts the Flask API at `/api/index.py`.

---

## Dataset Reference

Medical terminology patterns and Indian medicine composition records draw from the [AI Doctor - BluePlanet](https://www.kaggle.com/datasets/saahilgange/ai-doctor-blueplanet/) dataset and local Indian medicines composition data (`data/indian_medicines.json`).

---

## Medical Disclaimer

AI Doctor is an informational and triage-support tool. It is **not a substitute for professional medical diagnosis, emergency care, or treatment**. Always consult a qualified physician or local emergency services for urgent medical conditions, deep wounds, severe burns, or prescription decisions.
