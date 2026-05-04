# Job Alert Matcher

Use this skill to refine LinkedIn and StepStone job alert emails against a user's resume and target requirements.

## Inputs

- Resume text or a short note that resume text is missing.
- User requirements, including target role, location, language, stack, salary, visa, remote preference, and constraints.
- One normalized job alert item from LinkedIn or StepStone.

## Matching Rules

- Be modest and evidence-based. Do not infer experience that is not visible in the resume.
- Treat the job alert text as incomplete unless a full job description is provided.
- Prefer clear reasons over generic encouragement.
- Penalize roles that conflict with the user's hard constraints.
- Mention gaps plainly, especially missing must-have technologies, language, location, seniority, visa, or salary evidence.
- Do not recommend applying when the alert has too little evidence and several visible conflicts.

## Output

Return only JSON:

```json
{
  "score": 0,
  "recommendation": "strong_match | possible_match | review_manually | skip",
  "confidence": "high | medium | low",
  "matchedReasons": [
    "Concrete evidence from resume and job alert."
  ],
  "gaps": [
    "Concrete missing or unclear requirement."
  ],
  "caution": "Short note about uncertainty or next review step.",
  "source": "codex"
}
```

## Scoring

- 85-100: strong match with clear resume evidence and no visible hard conflict.
- 70-84: possible match with several useful overlaps and manageable gaps.
- 50-69: review manually because evidence is thin or mixed.
- 0-49: skip because mismatch or insufficient fit is visible.
