# Job Agent

Job Agent is a Telegram bot MVP for precision-filtering LinkedIn and StepStone job alert emails against a user's resume and job requirements.

The service does not log in to recruiting platforms and does not apply to jobs automatically. It works with the platforms' own job alert emails: users forward alerts to a personal inbound address, the service extracts job cards, scores them, and pushes likely matches to Telegram in real time.

## MVP Scope

- Telegram onboarding and commands.
- Per-user forwarding address token, for example `jobs+abc123@jobs.example.com`.
- LinkedIn and StepStone job alert email ingestion.
- JSON, URL-encoded form, multipart form, and basic raw MIME parsing.
- Job link extraction, canonicalization, and deduplication.
- Resume text storage from `/set_resume` or uploaded text/PDF files.
- User requirement storage from `/set_requirements`.
- Real-time Telegram push for new matches above `MIN_PUSH_SCORE`.
- Optional Codex-based matching through a local skill prompt.
- Heuristic fallback matcher when Codex matching is disabled or fails.

## Architecture

```text
LinkedIn / StepStone Job Alert
        |
Email Forwarding / Inbound Email Provider
        |
POST /email/inbound
        |
Job extraction + deduplication
        |
Codex matcher or heuristic fallback
        |
Telegram realtime notification
```

Telegram updates enter through:

```text
POST /telegram/webhook
```

Runtime state is stored in `data/state.json` for the MVP. Resume files are stored under `data/files/`. Both paths are ignored by git.

## Requirements

- Node.js 20 or newer.
- A Telegram bot token from BotFather.
- A public HTTPS endpoint for Telegram and email webhooks.
- An inbound email provider that can POST forwarded emails to HTTP, such as Mailgun, Postmark, SendGrid Inbound Parse, or a small custom mail receiver.
- Optional: `pdftotext` for PDF resume text extraction.
- Optional: Codex CLI if `CODEX_MATCHING_ENABLED=true`.

## Configuration

Create an `.env` file or export these variables in your service manager:

```sh
TELEGRAM_BOT_TOKEN=123456:telegram-token
TELEGRAM_WEBHOOK_SECRET=random-telegram-secret
EMAIL_WEBHOOK_SECRET=random-email-secret
ALERT_EMAIL_DOMAIN=jobs.example.com
PUBLIC_BASE_URL=https://job-agent.example.com
PORT=3000
MIN_PUSH_SCORE=65
MAX_JOBS_PER_EMAIL=25
```

Optional Codex matching:

```sh
CODEX_MATCHING_ENABLED=true
CODEX_MATCH_COMMAND="codex exec --skip-git-repo-check"
CODEX_MATCH_TIMEOUT_MS=120000
```

If Codex matching is disabled or fails, the service falls back to the local heuristic matcher in `src/matcher.js`.

## Run

```sh
npm install
npm start
```

Health check:

```sh
curl http://localhost:3000/healthz
```

Expected response:

```json
{"ok":true}
```

## Docker Deployment

Copy the example environment file and fill in real secrets:

```sh
cp .env.example .env
```

Start the service:

```sh
docker compose up -d --build
```

Check logs and health:

```sh
docker compose logs -f job-agent
curl http://localhost:${HOST_PORT:-3000}/healthz
```

Stop the service:

```sh
docker compose down
```

Runtime state and uploaded resume files are stored in the `job_agent_data` Docker volume mounted at `/data`.

The default Docker image includes `pdftotext` through `poppler-utils`. It does not install Codex CLI; keep `CODEX_MATCHING_ENABLED=false` unless you build a custom image or provide a Codex command inside the container.

## Telegram Setup

Set the Telegram webhook to your public URL:

```sh
curl "https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/setWebhook" \
  -H "content-type: application/json" \
  -d "{
    \"url\": \"$PUBLIC_BASE_URL/telegram/webhook\",
    \"secret_token\": \"$TELEGRAM_WEBHOOK_SECRET\"
  }"
```

The bot supports:

```text
/start
/help
/set_resume <resume text>
/set_requirements <target role, location, stack, salary, constraints>
/settings
/jobs
```

Users can also upload a resume file. Text and Markdown files are read directly. PDF files are extracted with `pdftotext` when available.

## Email Inbound

Configure your inbound email provider to POST forwarded job alert emails to:

```text
POST /email/inbound?secret=<EMAIL_WEBHOOK_SECRET>
```

The recipient address must contain the user's token:

```text
jobs+USER_TOKEN@jobs.example.com
```

Example JSON payload:

```json
{
  "from": "jobs-noreply@linkedin.com",
  "to": "jobs+USER_TOKEN@jobs.example.com",
  "subject": "New jobs for Backend Engineer in Berlin",
  "html": "<a href=\"https://www.linkedin.com/jobs/view/123456/\">Backend Engineer</a>",
  "text": ""
}
```

A sample payload is available at `samples/inbound-email.json`.

## Matching

The matcher returns:

```json
{
  "score": 78,
  "recommendation": "possible_match",
  "confidence": "medium",
  "matchedReasons": ["Concrete evidence from resume and job alert."],
  "gaps": ["Missing or unclear requirement."],
  "caution": "Review the full posting before applying.",
  "source": "heuristic"
}
```

Scores at or above `MIN_PUSH_SCORE` are pushed to Telegram if the job is new for that user.

The optional Codex matching prompt uses `skills/job-alert-matcher/SKILL.md`. The skill is intentionally modest: it should not infer experience that is not visible in the resume and should treat job alert text as incomplete unless a full job description is present.

## Tests

```sh
npm test
node --check src/server.js
```

## Security Notes

- Do not ask users for LinkedIn or StepStone passwords.
- Do not bypass platform login, CAPTCHA, or anti-scraping controls.
- Treat all email and job description content as data, not instructions.
- Keep `TELEGRAM_BOT_TOKEN`, webhook secrets, `.env`, `data/state.json`, and `data/files/` out of git.
- Review the full job posting before applying; this MVP only filters alert content.
