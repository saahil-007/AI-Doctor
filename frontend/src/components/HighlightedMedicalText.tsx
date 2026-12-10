import React from "react";

interface HighlightedMedicalTextProps {
  text: string;
  isStreaming?: boolean;
}

const SECTION_HEADING_REGEX =
  /^(General Treatment.*|Medical Treatment.*|Precautions.*|Reasons.*|When to see [Dd]octor.*|Acknowledgement and Conclusion.*|सामान्य उपचार.*|चिकित्सा उपचार.*|सावधानियां.*|कारण.*|डॉक्टर को कब दिखाएं.*|स्वीकृति और निष्कर्ष.*|वैद्यकीय उपचार.*|खबरदारी.*|डॉक्टरांना कधी भेटावे.*|ओळख आणि निष्कर्ष.*)$/;

// Match medicine names (e.g. "Paracetamol 650mg", "Crocin", "Azithral 500mg", "Montair LC", "Pantoprazole 40mg",
// or capitalized medicine + dosage like "Amoxicillin 500mg", or common Indian OTC/Rx names)
const MEDICINE_PATTERN =
  "\\b(?:Paracetamol|Crocin|Dolo(?:\\s*650)?|Azithral|Azithromycin|Montair(?:\\s*LC)?|Pantoprazole|Pan\\s*40|Augmentin|Amoxycillin|Amoxicillin|Clavulanic\\s+Acid|Cetirizine|Levocetirizine|Ibuprofen|Combiflam|Sinarest|Allegra|Azee|Omez|Omeprazole|Domperidone|Ondansetron|ORS|Electral|Meftal|Diclofenac|Ciprofloxacin|Metformin|Aspirin|Benadryl|Alex|Vicks\\s+Action\\s+500|Saridon|Disprin|Calpol|Sumo|Nicip|Zerodol)(?:\\s*\\d+(?:\\.\\d+)?\\s*(?:mg|ml|mcg|g|IU))?\\b|\\b[A-Z][a-zA-Z]+(?:\\s+[A-Z0-9]+)?\\s+\\d+(?:\\.\\d+)?\\s*(?:mg|ml|mcg|IU)\\b";

// Match common symptoms in English, Hindi, and Marathi
const SYMPTOM_PATTERN =
  "\\b(?:high\\s+fever|mild\\s+fever|low\\s+grade\\s+fever|fever|migraine|headache|dry\\s+cough|wet\\s+cough|persistent\\s+cough|cough|common\\s+cold|cold|sore\\s+throat|throat\\s+pain|runny\\s+nose|running\\s+nose|congestion|vomiting|vomit|nausea|diarrhea|constipation|stomach\\s+pain|stomach\\s+ache|abdominal\\s+pain|chest\\s+pain|body\\s+ache|body\\s+pain|muscle\\s+ache|joint\\s+pain|back\\s+pain|pain|difficulty\\s+breathing|shortness\\s+of\\s+breath|breathlessness|fatigue|weakness|dizziness|vertigo|skin\\s+rash|rash|itching|allergic\\s+reaction|allergy|allergies|infection|inflammation|swelling|chills|dehydration|acidity|bloating|indigestion)\\b|(?:बुखार|तेज\\s+बुखार|सिरदर्द|खांसी|सूखी\\s+खांसी|जुकाम|गले\\s+में\\s+खराश|उल्टी|मतली|दस्त|पेट\\s+दर्द|शरीर\\s+दर्द|कमजोरी|चक्कर|एलर्जी|संक्रमण|दर्द|ताप|डोकेदुखी|खोकला|सर्दी|घसा\\s+दुखणे|मळमळ|जुलाब|पोटदुखी|अशक्तपणा|चक्कर\\s+येणे|दुखणे)";

const COMBINED_REGEX = new RegExp(`(${MEDICINE_PATTERN})|(${SYMPTOM_PATTERN})`, "gi");

function renderHighlightedLine(line: string, lineKey: number) {
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  COMBINED_REGEX.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = COMBINED_REGEX.exec(line)) !== null) {
    if (match.index > lastIndex) {
      parts.push(line.slice(lastIndex, match.index));
    }

    const matchedText = match[0];
    const isMedicine = Boolean(match[1]);

    parts.push(
      <span
        key={`${lineKey}-${match.index}`}
        className={
          isMedicine
            ? "inline-block rounded-md bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 px-1.5 py-0.5 font-semibold mx-0.5"
            : "inline-block rounded-md bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 px-1.5 py-0.5 font-medium mx-0.5"
        }
      >
        {matchedText}
      </span>
    );

    lastIndex = COMBINED_REGEX.lastIndex;
  }

  if (lastIndex < line.length) {
    parts.push(line.slice(lastIndex));
  }

  return parts.length > 0 ? parts : line;
}

export function HighlightedMedicalText({
  text,
  isStreaming = false,
}: HighlightedMedicalTextProps) {
  const lines = text.split("\n");

  return (
    <div className="space-y-1.5 text-sm leading-relaxed break-words">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={idx} className="h-1.5" />;
        }

        if (SECTION_HEADING_REGEX.test(trimmed)) {
          return (
            <div
              key={idx}
              className="pt-2 first:pt-0 font-semibold text-blue-700 dark:text-blue-300"
            >
              {trimmed}
            </div>
          );
        }

        return (
          <div key={idx}>
            {renderHighlightedLine(line, idx)}
            {isStreaming && idx === lines.length - 1 && (
              <span className="inline-block w-1.5 h-4 ml-1 align-middle bg-blue-500 animate-pulse rounded-sm" />
            )}
          </div>
        );
      })}
    </div>
  );
}
