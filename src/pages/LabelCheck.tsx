import { useState, useRef, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  Camera, CheckCircle2, FileText, Image as ImageIcon, Info, Loader2, Plus, RotateCcw,
  ScanLine, Sparkles, X,
} from 'lucide-react';
import { GRADE_COLORS, gradeFromMetrics } from '@/lib/food';
import { addMeal } from '@/lib/storage';
import { syncAddMealToServer } from '@/lib/sync';
import { useAuth } from '@/lib/auth';
import type { FoodProduct, MealType, SafetyGrade } from '@/lib/types';
import ProductInstructionCards from '@/components/ProductInstructionCards';
import { EMPTY_LABEL_VALUES, parseLabelText, type LabelValues } from '@/lib/labelParser';
import { Alert, Badge, Button, Card, PageHeader } from '@/components/ui';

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
  const { session, userId, profile } = useAuth();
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

  // Attach stream to <video> AFTER cameraOn renders the video element.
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
      const { createWorker } = await import('tesseract.js');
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
    const created = addMeal({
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
    void syncAddMealToServer(created, Boolean(session?.isDemo));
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

  const detectedCount = values ? numFields.filter((f) => values[f.key] !== null).length : 0;
  const missingCount = numFields.length - detectedCount;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        eyebrow="Label OCR"
        icon={ScanLine}
        title="Nutrition Label Check"
        description="Point your camera or upload any nutrition table — nutrients are extracted on-device, graded instantly, and turned into product guidance."
        actions={
          !imageSrc ? (
            <Button
              type="button"
              variant="brandSoft"
              size="sm"
              onClick={runSampleTest}
              leftIcon={<Sparkles className="h-3.5 w-3.5" />}
            >
              Test with Sample Label
            </Button>
          ) : undefined
        }
      />

      {!imageSrc && (
        <div className="space-y-4">
          <Card className="overflow-hidden">
            {cameraOn ? (
              <div className="relative bg-black">
                <video ref={videoRef} autoPlay playsInline muted className="aspect-[4/3] w-full object-cover" />
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="h-3/5 w-4/5 rounded-2xl border-2 border-dashed border-[#c4b2ff]" />
                </div>
                <p className="absolute inset-x-0 bottom-0 bg-black/70 py-2 text-center text-xs font-medium text-white">
                  Fill the box with the Nutrition Facts table in bright light
                </p>
                <div className="absolute right-3 top-3 flex gap-2">
                  <Button type="button" size="sm" onClick={capture} leftIcon={<Camera className="h-3.5 w-3.5" />}>
                    Capture Photo
                  </Button>
                  <button
                    type="button"
                    onClick={stopCamera}
                    aria-label="Stop label camera"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface/95 text-ink shadow-card transition hover:bg-surface2"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid divide-y divide-line sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="flex flex-col items-center gap-1.5 px-6 py-10 text-ink2 transition-colors hover:bg-primary-soft/60 hover:text-primary-text"
                >
                  <span className="mb-1 flex h-14 w-14 items-center justify-center rounded-2xl border border-primary-soft2 bg-primary-soft text-primary-text">
                    <Camera className="h-7 w-7" />
                  </span>
                  <span className="text-sm font-bold">Open Label Camera</span>
                  <span className="text-xs text-muted">Live camera capture with OCR</span>
                </button>
                <label className="flex cursor-pointer flex-col items-center gap-1.5 px-6 py-10 text-ink2 transition-colors hover:bg-info-soft/60 hover:text-info-text focus-within:ring-2 focus-within:ring-inset focus-within:ring-primary">
                  <span className="mb-1 flex h-14 w-14 items-center justify-center rounded-2xl border border-info-line bg-info-soft text-info-text">
                    <ImageIcon className="h-7 w-7" />
                  </span>
                  <span className="text-sm font-bold">Upload Label Photo</span>
                  <span className="text-xs text-muted">JPG, PNG, or WebP up to 10 MB</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    onChange={(e) => onFile(e.target.files?.[0])}
                  />
                </label>
              </div>
            )}
          </Card>

          {error && <Alert tone="danger">{error}</Alert>}

          <Alert tone="info" icon={<FileText className="h-4 w-4" />}>
            Photos are processed <strong className="font-semibold">100% locally on your device</strong> via Tesseract
            OCR. Review and edit any recognized number before grading or logging.
          </Alert>

          {/* How it works */}
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { step: '1', title: 'Capture the label', text: 'Use your camera, upload a photo, or try the sample label.' },
              { step: '2', title: 'Review extracted values', text: 'Missing fields are highlighted so you can fill or correct them.' },
              { step: '3', title: 'Grade & log', text: 'See the live A–E grade, tailored guidance, and log it as a meal.' },
            ].map((item) => (
              <Card key={item.step} className="flex items-start gap-3 p-4">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-primary-soft2 bg-primary-soft font-display text-xs font-extrabold text-primary-text">
                  {item.step}
                </span>
                <div>
                  <p className="font-display text-sm font-bold text-ink">{item.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">{item.text}</p>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {imageSrc && (
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-5">
          <Card className="p-3">
            <img src={imageSrc} alt="Scanned nutrition label" className="max-h-72 w-full rounded-2xl bg-surface2 object-contain" />
          </Card>

          {scanning && (
            <Card className="space-y-4 p-5" role="status" aria-live="polite">
              <div className="flex items-center gap-3 text-sm font-semibold text-ink">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
                <span>{status || 'Reading label…'}</span>
              </div>
              <div className="space-y-2" aria-hidden="true">
                <div className="skeleton h-3 w-2/3 rounded-full" />
                <div className="skeleton h-3 w-1/2 rounded-full" />
                <div className="skeleton h-3 w-3/4 rounded-full" />
              </div>
              <p className="text-xs leading-relaxed text-muted">
                OCR runs entirely in your browser. The first scan may take a few extra seconds while the language model
                downloads.
              </p>
            </Card>
          )}

          {error && <Alert tone="danger">{error}</Alert>}

          {values && checkedProduct && !scanning && (
            <>
              <Card className="space-y-5 p-5 shadow-soft sm:p-6">
                {/* Product header with live grade */}
                <div className="flex items-start gap-4">
                  <span
                    title={`Safety grade ${checkedProduct.safetyGrade}`}
                    className={`flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl border ${
                      GRADE_COLORS[checkedProduct.safetyGrade]
                    }`}
                  >
                    <span className="font-display text-2xl font-extrabold leading-none">{checkedProduct.safetyGrade}</span>
                    <span className="mt-0.5 text-[11px] font-bold uppercase tracking-wide opacity-80">Grade</span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <label htmlFor="label-product-name" className="sr-only">
                        Product name
                      </label>
                      <input
                        id="label-product-name"
                        value={values.productName}
                        onChange={(e) => setValues({ ...values, productName: e.target.value })}
                        className="field min-w-0 flex-1 !py-2 font-display text-base font-extrabold sm:text-lg"
                        placeholder="Product name"
                      />
                      <Badge tone="neutral">On-device OCR</Badge>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-muted">
                      Edit the product name or any OCR number below — grade and product instructions update instantly.
                    </p>
                  </div>
                </div>

                {/* OCR confidence summary */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface2 px-3.5 py-3 text-xs text-ink2">
                  <span className="flex items-start gap-2">
                    <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary-text" />
                    <span>
                      OCR detected{' '}
                      <strong className="font-bold text-ink">
                        {detectedCount} of {numFields.length}
                      </strong>{' '}
                      nutrition fields. Values are estimates — review highlighted fields before logging.
                    </span>
                  </span>
                  <Badge tone={missingCount > 0 ? 'warning' : 'success'}>
                    {missingCount > 0 ? `${missingCount} missing` : 'All fields detected'}
                  </Badge>
                </div>

                {/* Editable fields */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                  {numFields.map((f) => {
                    const missing = values[f.key] === null;
                    return (
                      <label
                        key={f.key}
                        className={`block rounded-xl border p-2.5 transition-colors focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/15 ${
                          missing ? 'border-warn-line bg-warn-soft' : 'border-line bg-surface2'
                        }`}
                      >
                        <span
                          className={`block text-[11px] font-bold uppercase tracking-wide ${
                            missing ? 'text-warn-text' : 'text-muted'
                          }`}
                        >
                          {f.label} ({f.unit})
                        </span>
                        <input
                          type="number"
                          step="0.1"
                          inputMode="decimal"
                          value={values[f.key] ?? ''}
                          onChange={(e) => updateNumField(f.key, e.target.value)}
                          placeholder="—"
                          aria-label={`${f.label} in ${f.unit}${missing ? ' (not detected)' : ''}`}
                          className="mt-0.5 w-full bg-transparent font-display text-sm font-extrabold text-ink placeholder:text-faint focus:outline-none"
                        />
                        {missing && <span className="mt-0.5 block text-[11px] font-semibold text-warn-text">Not detected</span>}
                      </label>
                    );
                  })}
                </div>

                {values.ingredients && (
                  <div>
                    <p className="field-label">Detected ingredients</p>
                    <p className="rounded-xl border border-line bg-surface2 p-3 text-xs leading-relaxed text-ink2">
                      {values.ingredients}
                    </p>
                  </div>
                )}

                {rawText && (
                  <details className="group rounded-2xl border border-line bg-surface2/60">
                    <summary className="cursor-pointer list-none px-3.5 py-2.5 text-xs font-semibold text-ink2 transition-colors hover:text-ink">
                      <span className="inline-flex items-center gap-2">
                        <FileText className="h-3.5 w-3.5 text-muted" /> View raw OCR text
                        <span className="text-[11px] font-normal text-faint group-open:hidden">(collapsed)</span>
                      </span>
                    </summary>
                    <pre className="max-h-56 overflow-auto whitespace-pre-wrap border-t border-line px-3.5 py-3 text-[11px] leading-relaxed text-muted">
                      {rawText}
                    </pre>
                  </details>
                )}

                {/* Log actions */}
                <div className="grid gap-3 border-t border-line pt-4 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-end">
                  <div>
                    <label htmlFor="label-meal-type" className="field-label">
                      Log as
                    </label>
                    <select
                      id="label-meal-type"
                      value={mealType}
                      onChange={(e) => setMealType(e.target.value as MealType)}
                      className="field field-select sm:w-36"
                    >
                      <option value="breakfast">Breakfast</option>
                      <option value="lunch">Lunch</option>
                      <option value="dinner">Dinner</option>
                      <option value="snack">Snack</option>
                    </select>
                  </div>
                  <Button
                    type="button"
                    variant="primary"
                    fullWidth
                    disabled={loggedDone}
                    onClick={logCheckedProduct}
                    leftIcon={loggedDone ? <CheckCircle2 className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                  >
                    {loggedDone ? 'Logged to Dashboard!' : 'Log Product as Meal'}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={reset}
                    leftIcon={<RotateCcw className="h-4 w-4" />}
                    className="w-full sm:w-auto"
                  >
                    Scan Another
                  </Button>
                </div>
              </Card>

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
