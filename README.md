# SaveYourLife

**Precision Nutrition, Barcode & Label Scanner, and AI Health Coach**

Live Demo: **https://saveyourlife-app.netlify.app/**

SaveYourLife is a local-first, light-themed health and nutrition web app built with React, TypeScript, Vite, and Tailwind CSS. It calculates clinical body-based nutrient targets, searches global food databases, reads packaged nutrition labels on-device via OCR, generates product-specific guidance cards, and provides an interactive AI nutrition & fitness coach.

---

## Key Features

- **Local-First Auth & OTP Password Reset**
  - Sign in with email or phone number, create local accounts with salted SHA-256 password hashing, or explore immediately via **Try Demo Profile (7 days pre-loaded)**.
  - Built-in **Forgot Password** flow supporting 6-digit OTP verification via Email or Phone Number (`src/lib/storage.ts`, `src/pages/Login.tsx`).
- **Official Body & Nutrient Blueprint** (`src/lib/nutrition.ts`)
  - **BMR:** Mifflin-St Jeor equation
  - **TDEE:** BMR × Physical Activity Level (`1.2`–`1.9`), adjusted by goal (`−500 kcal` fat loss / `+300 kcal` lean gain) with clinical calorie floors
  - **Macros & Guardrails:** ISSN/AMDR protein (`1.2–2.0 g/kg`), fat (`25–28%` kcal), carbs, IOM dietary fiber (`14 g / 1,000 kcal`), WHO sugar limit (`<10%` kcal), AHA/WHO sodium cap (`2,300 mg`), EFSA hydration (`35 ml/kg`), plus BMI and healthy weight range
- **Global Food Search & Barcode Scanner** (`src/pages/Scanner.tsx`, `src/lib/food.ts`, `src/lib/foodDb.ts`)
  - Searches concurrently across a curated **Local Verified** database (Indian, US, high-protein, whole foods, snacks, drinks), **Open Food Facts** (`search.openfoodfacts.org`), and **USDA FoodData Central**.
  - Supports live webcam barcode scanning and image-file barcode decoding (`@zxing/library`), portion multipliers (`0.5×`–`2×`), custom gram scaling, and manual meal entry.
- **On-Device Nutrition Label OCR Check** (`src/pages/LabelCheck.tsx`, `src/lib/labelParser.ts`)
  - Capture a nutrition facts table with your camera, upload an image, or click **Test with Sample Label**.
  - Preprocesses images onto a high-contrast grayscale canvas and extracts nutrients locally via `tesseract.js`, with editable fields, `A–E` safety grading, and one-click meal logging.
- **Product Instruction Cards & Post-Meal Movement** (`src/components/ProductInstructionCards.tsx`, `src/lib/productGuidance.ts`, `src/components/ExerciseSuggestion.tsx`)
  - Dynamically generates 4 tailored guidance cards (*Portion & Budget*, *How to Prepare & Pair This*, *Label & Safety Breakdown*, and *Timing & Habit Guidance*) plus gym or home movement suggestions.
- **Context-Aware AI Coach** (`src/components/CoachCard.tsx`, `src/lib/coach.ts`)
  - Answers everyday nutrition, food-quality, workout, macro, hydration, and body-formula questions using your live profile and logged day — with optional Groq (`llama-3.1-8b-instant`) and USDA API key support in **Settings**.
- **Daily Tracking, Key Health Pillars & Progress Charts** (`src/pages/Dashboard.tsx`, `src/pages/Progress.tsx`, `src/components/HealthyKeyPoints.tsx`)
  - Track calories, macros, fiber/sugar/sodium, steps, hydration, sleep, workouts, and weigh-ins across 7, 14, and 30-day charts alongside **Key Points to Stay Healthy**.

---

## Tech Stack

- **Frontend:** React 18, TypeScript 5.5, Vite 7, Tailwind CSS 3, Framer Motion, Lucide React, Roboto (Google Fonts)
- **Scanning & OCR:** `@zxing/library`, `tesseract.js`
- **Data & APIs:** Browser `localStorage`, Open Food Facts API, USDA FoodData Central API, `date-fns`

---

## Project Structure

```text
project/
├── index.html
├── package.json
├── tailwind.config.js
├── vite.config.ts
├── vercel.json
└── src/
    ├── App.tsx
    ├── index.css
    ├── main.tsx
    ├── components/
    │   ├── CoachCard.tsx
    │   ├── ExerciseSuggestion.tsx
    │   ├── HealthyKeyPoints.tsx
    │   └── ProductInstructionCards.tsx
    ├── lib/
    │   ├── auth.tsx
    │   ├── coach.ts
    │   ├── food.ts
    │   ├── foodDb.ts
    │   ├── labelParser.ts
    │   ├── nutrition.ts
    │   ├── productGuidance.ts
    │   ├── storage.ts
    │   └── types.ts
    └── pages/
        ├── Dashboard.tsx
        ├── LabelCheck.tsx
        ├── Login.tsx
        ├── Onboarding.tsx
        ├── Progress.tsx
        └── Scanner.tsx
```

---

## Getting Started Locally

### Prerequisites
- Node.js 18+ and npm

### Install & Run

```bash
npm install
npm run dev
```

*(On Windows PowerShell if `npm.ps1` execution is restricted, use `npm.cmd install` and `npm.cmd run dev`.)*

### Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server on port `5173` |
| `npm run build` | Build the production bundle into `dist/` |
| `npm run preview` | Preview the production `dist/` build locally |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run lint` | Run ESLint across the project |

---

## Deployment

The app compiles into static files inside `dist/` and requires **no backend server or environment variables**:

- **Netlify Drop:** Run `npm run build` and upload `dist/` at `https://app.netlify.com/drop` (deployed live at https://saveyourlife-app.netlify.app/).
- **Vercel:** Includes `vercel.json` configured for Vite (`npm run build` → `dist/`) with SPA rewrites.

> **Note:** Live camera features (**Barcode** and **Label Check**) require `https://` in production (or `localhost` locally).

---

## Disclaimer

Calorie, macro, and burned-energy calculations use standard clinical equations (Mifflin-St Jeor, IOM, WHO/AHA, EFSA) for general wellness guidance and are not medical advice.
