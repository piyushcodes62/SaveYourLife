import { useState, useRef, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  Loader2, Camera, X, RotateCcw, Image as ImageIcon, FileText, Plus, Sparkles, CheckCircle2,
} from 'lucide-react';
import { GRADE_COLORS, gradeFromMetrics } from '@/lib/food';
import { addMeal } from '@/lib/storage';
import { useAuth } from '@/lib/auth';
import type { FoodProduct, MealType, SafetyGrade } from '@/lib/types';
import ProductInstructionCards from '@/components/ProductInstructionCards';
import { EMPTY_LABEL_VALUES, parseLabelText, type LabelValues } from '@/lib/labelParser';
import { createWorker } from 'tesseract.js';

const EMPTY = EMPTY_LABEL_VALUES;

const INGREDIENT_FLAGS: { pattern: RegExp; note: string }[] = [
  { pattern: /\b(palm oil|palmolein|palm olein)\b/i, note: 'Contains palm oil — higher in saturated fat' },
  { pattern: /\b(hydrogenated|vanaspati)\b/i, note: 'Hydrogenated fat — may contain trans fats, avoid' },
  { pattern: /\b(high fructose corn syrup|corn syrup|glucose syrup)\b/i, note: 'Added liquid sugar syrup' },
  { pattern: /\b(maida|refined wheat flour|refined flour|enriched flour|all purpose flour)\b/i, note: 'Refined flour — low natural fiber' },
  { pattern: /\b(msg|monosodium glutamate|e621)\b/i, note: 'MSG flavor enhancer present' },
  { pattern: /\b(aspartame|sucralose|acesulfame|saccharin)\b/i, note: 'Artificial sweetener present' },
  { pattern: /\b(tartrazine|e102|sunset yellow|e110|allura red|e129)\b/i, note: 'Synthetic food dye present' },
  { pattern: /\b(sodium nitrite|sodium nitrate|e250|e251)\b/i, note: 'Nitrite/nitrate preservative' },
];

function buildNotesFromValues(v: LabelValues): string[] {
  const notes: string[] = [];
  if (v.calories === null && v.sugar === null && v.protein === null && v.fat === null) {
    return ['Could not extract clear numbers — edit the fields below or retake in brighter, even light.'];
  }
  if ((v.sugar ?? 0) > 22) notes.push(`Very high in sugar (${v.sugar}g)`);
  else if ((v.sugar ?? 0) > 10) notes.push(`High in sugar (${v.sugar}g)`);
  if ((v.sodium ?? 0) > 600) notes.push(`High in sodium (${v.sodium}mg)`);
  if ((v.satFat ?? 0) > 8) notes.push(`High in saturated fat (${v.satFat}g)`);
  if ((v.fiber ?? 0) >= 5) notes.push(`Good dietary fiber (${v.fiber}g)`);
  if ((v.protein ?? 0) >= 10) notes.push(`Protein-rich (${v.protein}g)`);

  const ing = (v.ingredients || '').toLowerCase();
  for (const flag of INGREDIENT_FLAGS) {
    if (flag.pattern.test(ing)) notes.push(flag.note);
  }
  if (!notes.length) notes.push('No major red flags spotted on this label');
  return notes;
}

// Preprocess image onto high-contrast grayscale canvas to improve Tesseract accuracy
async function preprocessForOcr(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = img.width < 900 ? Math.min(2, 900 / Math.max(1, img.width)) : 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(dataUrl);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const d = imgData.data;
      for (let i = 0; i < d.length; i += 4) {
        const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        // Gentle contrast stretch
        const contrasted = Math.max(0, Math.min(255, (gray - 128) * 1.35 + 128));
        d[i] = contrasted;
        d[i + 1] = contrasted;
        d[i + 2] = contrasted;
      }
      ctx.putImageData(imgData, 0, 0);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

// Generate a synthetic crisp Nutrition Facts label image to test OCR end-to-end
function generateSampleLabelImage(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 620;
  canvas.height = 540;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 4;
  ctx.strokeRect(20, 20, 580, 500);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 34px Arial, sans-serif';
  ctx.fillText('Nutrition Facts', 40, 70);
  ctx.font = '20px Arial, sans-serif';
  ctx.fillText('Serving Size 50g', 40, 105);
  ctx.fillRect(40, 120, 540, 6);

  const lines = [
    ['Calories 210', 160, 'bold 28px Arial, sans-serif'],
    ['Total Fat 6g', 200, '22px Arial, sans-serif'],
    ['Saturated Fat 1.5g', 234, '20px Arial, sans-serif'],
    ['Sodium 380mg', 268, '22px Arial, sans-serif'],
    ['Total Carbohydrate 30g', 302, '22px Arial, sans-serif'],
    ['Dietary Fiber 5g', 336, '20px Arial, sans-serif'],
    ['Total Sugars 11g', 370, '20px Arial, sans-serif'],
    ['Protein 8g', 404, 'bold 22px Arial, sans-serif'],
  ] as const;

  for (const [text, y, font] of lines) {
    ctx.font = font;
    ctx.fillText(text, 40, y);
  }
  ctx.fillRect(40, 422, 540, 3);
  ctx.font = '17px Arial, sans-serif';
  ctx.fillText('Ingredients: Whole grain oats, palm oil, sugar, whey milk protein.', 40, 458);
  return canvas.toDataURL('image/png');
}

export default function LabelCheck({ onLogged }: { onLogged?: () => void }) {
  const { userId, profile } = useAuth();
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState<LabelValues | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [rawText, setRawText] = useState<string | null>(null);
  const [mealType, setMealType] = useState<MealType>('snack');
  const [loggedDone, setLoggedDone] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // FIXED: Attach stream to <video> AFTER cameraOn renders the video element!
  useEffect(() => {
    if (!cameraOn || !videoRef.current || !streamRef.current) return;
    const video = videoRef.current;
    video.srcObject = streamRef.current;
    video.play().catch(() => {
      // autoplay handled by muted + playsInline
    });
  }, [cameraOn]);

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const startCamera = async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera API is unavailable in this browser context. Upload a photo or run the sample test.');
      return;
    }
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } },
        });
      } catch {
        // Fallback for laptop/desktop webcams without facingMode: environment
        stream = await navigator.mediaDevices.getUserMedia({ video: true });
      }
      streamRef.current = stream;
      setCameraOn(true);
    } catch (e) {
      const msg =
        e instanceof DOMException && e.name === 'NotAllowedError'
          ? 'Camera permission denied. Allow camera access or upload a photo instead.'
          : 'Could not start camera. Check if another app is using it, or upload a photo instead.';
      setError(msg);
    }
  };

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraOn(false);
  };

  const capture = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.videoWidth === 0) {
      setError('Camera frame is still warming up — wait one second and tap Capture again.');
      return;
    }
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    const data = canvas.toDataURL('image/jpeg', 0.92);
    stopCamera();
    void runOcr(data);
  };

  const onFile = (file: File | undefined) => {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Please choose a JPG, PNG, or WebP image of the nutrition label.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Image is too large (max 10 MB).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => void runOcr(String(reader.result));
    reader.readAsDataURL(file);
  };

  const runOcr = async (dataUrl: string) => {
    setImageSrc(dataUrl);
    setValues(null);
    setError(null);
    setLoggedDone(false);
    setScanning(true);
    setStatus('Enhancing contrast & loading OCR engine…');
    try {
      const processed = await preprocessForOcr(dataUrl);
      const worker = await createWorker('eng');
      setStatus('Reading nutrition facts & ingredients…');
      const { data } = await worker.recognize(processed);
      await worker.terminate();
      const text = data?.text || '';
      setRawText(text.trim() ? text : null);
      setValues(parseLabelText(text));
    } catch {
      setError('Could not read the photo. You can still type the numbers manually or retry in brighter lighting.');
      setValues({ ...EMPTY });
    } finally {
      setScanning(false);
      setStatus(null);
    }
  };

  const runSampleTest = () => {
    const sampleUrl = generateSampleLabelImage();
    void runOcr(sampleUrl);
  };

  const reset = () => {
    setImageSrc(null);
    setValues(null);
    setError(null);
    setRawText(null);
    setLoggedDone(false);
  };

  const updateNumField = (key: keyof LabelValues, raw: string) => {
    if (!values) return;
    const num = raw.trim() === '' ? null : parseFloat(raw);
    setValues({
      ...values,
      [key]: num !== null && Number.isFinite(num) ? num : null,
    });
  };

  // Compute live grade & FoodProduct from values (supports live editing!)
  const checkedProduct: FoodProduct | null = values
    ? (() => {
        const g = values.servingG && values.servingG > 0 ? values.servingG : 100;
        const scaleTo100 = 100 / g;
        const grade: SafetyGrade = gradeFromMetrics({
          sugarPer100: (values.sugar ?? 0) * scaleTo100,
          sodiumMgPer100: (values.sodium ?? 0) * scaleTo100,
          satFatPer100: (values.satFat ?? 0) * scaleTo100,
          fiberPer100: (values.fiber ?? 0) * scaleTo100,
          proteinPer100: (values.protein ?? 0) * scaleTo100,
        });
        const notes = buildNotesFromValues(values);
        return {
          name: values.productName.trim() || 'Checked Label Product',
          brand: null,
          barcode: `label-${Date.now()}`,
          servingG: g,
          servingLabel: `${g}g`,
          source: 'Label Scan',
          perServing: {
            calories: Math.round(values.calories ?? 0),
            protein: values.protein ?? 0,
            carbs: values.carbs ?? 0,
            fat: values.fat ?? 0,
            fiber: values.fiber ?? 0,
            sugar: values.sugar ?? 0,
            sodium: Math.round(values.sodium ?? 0),
          },
          nutriScore: grade,
          ingredientsText: values.ingredients,
          additives: [],
          safetyGrade: grade,
          safetyNotes: notes,
        };
      })()
    : null;

  const logCheckedProduct = () => {
    if (!userId || !checkedProduct) return;
    addMeal({
      user_id: userId,
      name: checkedProduct.name,
      brand: 'Label Scan',
      barcode: null,
      meal_type: mealType,
      serving_g: checkedProduct.servingG,
      calories: checkedProduct.perServing.calories,
      protein_g: checkedProduct.perServing.protein,
      carbs_g: checkedProduct.perServing.carbs,
      fat_g: checkedProduct.perServing.fat,
      fiber_g: checkedProduct.perServing.fiber,
      sugar_g: checkedProduct.perServing.sugar,
      sodium_mg: checkedProduct.perServing.sodium,
      nutri_score: checkedProduct.safetyGrade,
      safety_grade: checkedProduct.safetyGrade,
      additives_count: 0,
      safety_notes: checkedProduct.safetyNotes,
    });
    setLoggedDone(true);
    if (onLogged) setTimeout(onLogged, 900);
  };

  const numFields: { key: keyof LabelValues; label: string; unit: string }[] = [
    { key: 'servingG', label: 'Serving', unit: 'g' },
    { key: 'calories', label: 'Calories', unit: 'kcal' },
    { key: 'protein', label: 'Protein', unit: 'g' },
    { key: 'carbs', label: 'Carbs', unit: 'g' },
    { key: 'fat', label: 'Total Fat', unit: 'g' },
    { key: 'satFat', label: 'Sat. Fat', unit: 'g' },
    { key: 'fiber', label: 'Fiber', unit: 'g' },
    { key: 'sugar', label: 'Sugar', unit: 'g' },
    { key: 'sodium', label: 'Sodium', unit: 'mg' },
  ];

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display font-bold text-slate-900">Nutrition Label Check</h1>
          <p className="text-sm text-slate-500">
            Point your camera or upload any nutrition table — extracts nutrients on-device, grades it, and generates product instructions.
          </p>
        </div>
        {!imageSrc && (
          <button
            type="button"
            onClick={runSampleTest}
            className="self-start inline-flex items-center gap-1.5 text-xs font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 px-3.5 py-2 rounded-xl transition"
          >
            <Sparkles className="w-3.5 h-3.5" /> Test with Sample Label
          </button>
        )}
      </div>

      {!imageSrc && (
        <div className="space-y-4">
          <div className="rounded-3xl overflow-hidden border border-slate-200 bg-white shadow-card">
            {cameraOn ? (
              <div className="relative bg-slate-900">
                <video ref={videoRef} autoPlay playsInline muted className="w-full aspect-[4/3] object-cover" />
                <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                  <div className="w-4/5 h-3/5 border-2 border-dashed border-emerald-400 rounded-2xl" />
                </div>
                <p className="absolute bottom-2 inset-x-0 text-center text-xs text-white bg-slate-900/70 py-1.5">
                  Fill the box with the Nutrition Facts table in bright light
                </p>
                <div className="absolute top-3 right-3 flex gap-2">
                  <button
                    type="button"
                    onClick={capture}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm px-4 py-2 rounded-xl shadow transition"
                  >
                    Capture Photo
                  </button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="bg-white/90 hover:bg-white text-slate-900 rounded-xl p-2 shadow transition"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                <button
                  type="button"
                  onClick={startCamera}
                  className="flex flex-col items-center gap-2 py-10 px-6 text-slate-700 hover:bg-emerald-50/50 hover:text-emerald-800 transition"
                >
                  <Camera className="w-8 h-8 text-emerald-600" />
                  <span className="text-sm font-bold">Open Label Camera</span>
                  <span className="text-xs text-slate-500">Live camera capture with OCR</span>
                </button>
                <label className="flex flex-col items-center gap-2 py-10 px-6 text-slate-700 hover:bg-sky-50/50 hover:text-sky-800 cursor-pointer transition">
                  <ImageIcon className="w-8 h-8 text-sky-600" />
                  <span className="text-sm font-bold">Upload Label Photo</span>
                  <span className="text-xs text-slate-500">JPG, PNG, or WebP from gallery</span>
                  <input type="file" accept="image/*" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} />
                </label>
              </div>
            )}
          </div>

          {error && (
            <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-2.5">{error}</p>
          )}

          <div className="flex items-start gap-3 text-xs text-slate-600 bg-white border border-slate-200/80 rounded-2xl p-4 shadow-card">
            <FileText className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
            <p>
              Photos are processed 100% locally on your device via Tesseract OCR. You can also edit any recognized number before grading or logging.
            </p>
          </div>
        </div>
      )}

      {imageSrc && (
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
          <div className="rounded-3xl overflow-hidden border border-slate-200 bg-white p-3 shadow-card">
            <img src={imageSrc} alt="Food label" className="w-full max-h-72 object-contain rounded-2xl bg-slate-50" />
          </div>

          {scanning && (
            <div className="flex items-center gap-3 text-sm font-semibold text-slate-700 bg-white border border-slate-200 rounded-2xl px-4 py-3.5 shadow-card">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-600" /> {status || 'Reading label…'}
            </div>
          )}

          {error && (
            <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-2.5">{error}</p>
          )}

          {values && checkedProduct && !scanning && (
            <>
              <div className="bg-white border border-slate-200 rounded-3xl p-6 space-y-5 shadow-soft">
                <div className="flex items-center gap-4">
                  <span
                    className={`w-14 h-14 rounded-2xl border flex items-center justify-center text-2xl font-extrabold shrink-0 ${
                      GRADE_COLORS[checkedProduct.safetyGrade]
                    }`}
                  >
                    {checkedProduct.safetyGrade}
                  </span>
                  <div className="flex-1 min-w-0">
                    <input
                      value={values.productName}
                      onChange={(e) => setValues({ ...values, productName: e.target.value })}
                      className="w-full font-display font-bold text-lg text-slate-900 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 focus:outline-none focus:bg-white focus:border-emerald-500"
                      placeholder="Product name"
                    />
                    <p className="text-xs text-slate-500 mt-1">
                      Edit product name or any OCR number below — grade & instructions update instantly.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5">
                  {numFields.map((f) => (
                    <label key={f.key} className="block bg-slate-50 border border-slate-200/80 rounded-xl p-2.5">
                      <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                        {f.label} ({f.unit})
                      </span>
                      <input
                        type="number"
                        step="0.1"
                        value={values[f.key] ?? ''}
                        onChange={(e) => updateNumField(f.key, e.target.value)}
                        placeholder="—"
                        className="mt-0.5 w-full bg-transparent text-sm font-extrabold text-slate-900 focus:outline-none"
                      />
                    </label>
                  ))}
                </div>

                {values.ingredients && (
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">Detected Ingredients</p>
                    <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200/70 rounded-xl p-3 leading-relaxed">
                      {values.ingredients}
                    </p>
                  </div>
                )}

                {rawText && (
                  <details className="text-xs text-slate-500">
                    <summary className="cursor-pointer font-semibold hover:text-slate-700">View raw OCR text</summary>
                    <pre className="mt-2 whitespace-pre-wrap bg-slate-50 border border-slate-200 rounded-xl p-3 text-[11px] text-slate-600">
                      {rawText}
                    </pre>
                  </details>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                  <select
                    value={mealType}
                    onChange={(e) => setMealType(e.target.value as MealType)}
                    className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-xs font-bold text-slate-700"
                  >
                    <option value="breakfast">Breakfast</option>
                    <option value="lunch">Lunch</option>
                    <option value="dinner">Dinner</option>
                    <option value="snack">Snack</option>
                  </select>
                  <button
                    type="button"
                    onClick={logCheckedProduct}
                    className="flex-1 flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 px-4 rounded-xl text-sm transition"
                  >
                    {loggedDone ? (
                      <>
                        <CheckCircle2 className="w-4 h-4" /> Logged to Dashboard!
                      </>
                    ) : (
                      <>
                        <Plus className="w-4 h-4" /> Log Product as Meal
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={reset}
                    className="flex items-center justify-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold py-2.5 px-4 rounded-xl text-sm transition"
                  >
                    <RotateCcw className="w-4 h-4" /> Scan Another
                  </button>
                </div>
              </div>

              {/* Product-specific instruction cards */}
              <ProductInstructionCards product={checkedProduct} profile={profile} />
            </>
          )}
        </motion.div>
      )}

      <canvas ref={canvasRef} className="hidden" />
    </div>
  );
}
