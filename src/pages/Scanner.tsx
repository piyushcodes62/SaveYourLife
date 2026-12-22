import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Barcode, Bookmark, Camera, CheckCircle2, Globe, Info, PenLine, Plus, RotateCcw,
  ScanLine, Search, Upload, Utensils, X,
} from 'lucide-react';
import { lookupBarcode, sanitizeImageUrl, searchProducts, GRADE_COLORS } from '@/lib/food';
import type { FoodCategory } from '@/lib/foodDb';
import { addMeal, getMeals } from '@/lib/storage';
import { syncAddMealToServer, trackLifecycleEvent } from '@/lib/sync';
import { useAuth } from '@/lib/auth';
import type { FoodProduct, MealType } from '@/lib/types';
import ExerciseSuggestion from '@/components/ExerciseSuggestion';
import ProductInstructionCards from '@/components/ProductInstructionCards';
import HealthyKeyPoints from '@/components/HealthyKeyPoints';
import {
  Alert, Badge, Button, Card, EmptyState, PageHeader, Segmented, type BadgeTone,
} from '@/components/ui';
import type { BrowserMultiFormatReader } from '@zxing/library';

const MEAL_TYPES: { id: MealType; label: string }[] = [
  { id: 'breakfast', label: 'Breakfast' },
  { id: 'lunch', label: 'Lunch' },
  { id: 'dinner', label: 'Dinner' },
  { id: 'snack', label: 'Snack' },
];

const CATEGORIES: { id: FoodCategory | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'indian', label: 'Indian' },
  { id: 'protein', label: 'High Protein' },
  { id: 'whole', label: 'Whole Foods' },
  { id: 'packaged', label: 'Packaged' },
  { id: 'snack', label: 'Snacks' },
  { id: 'drink', label: 'Drinks' },
];

type Tab = 'search' | 'barcode' | 'manual';

/** Human-readable provenance so users can distinguish verified, estimated, and community data. */
function sourceMeta(product: FoodProduct): { label: string; tone: BadgeTone; detail: string } {
  const missing = product.missingNutrients?.length ?? 0;
  if (product.source === 'Local Verified' || product.source === 'Label Scan' || product.source === 'Saved Food') {
    return {
      label: 'Verified',
      tone: 'success',
      detail:
        product.source === 'Label Scan'
          ? 'Extracted from your scanned nutrition label — verify against the physical package.'
          : 'Curated or user-verified values from your local library.',
    };
  }
  if (product.source === 'Manual') {
    return {
      label: 'Manual entry',
      tone: 'neutral',
      detail: 'Values entered manually — not verified against a database or label.',
    };
  }
  if (product.isEstimated || missing > 0) {
    return {
      label: 'Estimated',
      tone: 'warning',
      detail: `Community database entry from ${product.source ?? 'an external source'} with ${missing} unreported nutrient field${missing === 1 ? '' : 's'}.`,
    };
  }
  return {
    label: 'Database',
    tone: 'info',
    detail: `Reported by ${product.source ?? 'a community database'} — not individually lab-verified. Check the packaging when precision matters.`,
  };
}

export default function Scanner({
  onNavigate,
  onOpenPricing,
}: {
  onNavigate?: (tab: string) => void;
  onOpenPricing?: () => void;
}) {
  const { userId, profile } = useAuth();
  const [tab, setTab] = useState<Tab>('search');
  const [category, setCategory] = useState<FoodCategory | 'all'>('all');
  const [barcode, setBarcode] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<FoodProduct[]>([]);
  const [sourcesUsed, setSourcesUsed] = useState<string[]>([]);
  const [selected, setSelected] = useState<FoodProduct | null>(null);
  const [mealType, setMealType] = useState<MealType>('lunch');
  const [saved, setSaved] = useState(false);
  const [savedFoodNotice, setSavedFoodNotice] = useState<string | null>(null);

  // Barcode camera state
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const readerRef = useRef<BrowserMultiFormatReader | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // Manual entry state
  const [mName, setMName] = useState('');
  const [mBrand, setMBrand] = useState('');
  const [mGrams, setMGrams] = useState('150');
  const [mCal, setMCal] = useState('');
  const [mProtein, setMProtein] = useState('');
  const [mCarbs, setMCarbs] = useState('');
  const [mFat, setMFat] = useState('');
  const [mFiber, setMFiber] = useState('');
  const [mSugar, setMSugar] = useState('');
  const [mSodium, setMSodium] = useState('');

  const [servingInput, setServingInput] = useState<string>('');

  // Load suggestions when browsing categories with an empty query,
  // or run debounced global search across ALL world foods as the user types.
  useEffect(() => {
    if (tab !== 'search') return;
    let active = true;
    const trimmed = query.trim();

    if (!trimmed) {
      if (category === 'all') {
        setResults([]);
        setSourcesUsed([]);
        setError(null);
        return;
      }
      (async () => {
        try {
          const out = await searchProducts('', category);
          if (active) {
            setResults(out.results);
            setSourcesUsed(out.sourcesUsed);
            setError(null);
          }
        } catch {
          if (active) {
            setResults([]);
            setSourcesUsed([]);
            setError('Could not load foods right now. Please try again or use manual entry.');
          }
        }
      })();
      return () => {
        active = false;
      };
    }

    // Immediate local matches while remote APIs load
    const timer = setTimeout(async () => {
      if (category !== 'all') setCategory('all');
      setBusy(true);
      setError(null);
      try {
        const out = await searchProducts(trimmed, 'all');
        if (active) {
          setResults(out.results);
          setSourcesUsed(out.sourcesUsed);
          if (!out.results.length) {
            setError('No products matched globally. Try another spelling or enter it in Manual.');
          }
        }
      } finally {
        if (active) setBusy(false);
      }
    }, 420);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [category, tab, query]);

  // Barcode camera lifecycle (lazy-loads @zxing/library only when camera opens)
  useEffect(() => {
    if (!cameraOn) return;
    let cancelled = false;
    let reader: BrowserMultiFormatReader | null = null;

    const start = async () => {
      const { BrowserMultiFormatReader: ReaderCls, NotFoundException } = await import('@zxing/library');
      if (cancelled) return;
      reader = new ReaderCls();
      readerRef.current = reader;
      await new Promise((r) => setTimeout(r, 60));
      if (cancelled || !videoRef.current) return;
      try {
        await reader.decodeFromVideoDevice(null, videoRef.current, (result, err) => {
          if (cancelled) return;
          if (err && !(err instanceof NotFoundException)) {
            return;
          }
          if (result) {
            const text = result.getText().replace(/\D/g, '');
            if (text.length >= 8) {
              setBarcode(text);
              setCameraOn(false);
              reader?.reset();
              void runBarcodeLookup(text);
            }
          }
        });
      } catch (e) {
        if (!cancelled) {
          const msg =
            e instanceof DOMException && e.name === 'NotAllowedError'
              ? 'Camera permission denied. Allow camera access or upload a barcode photo below.'
              : 'No live camera detected or camera busy. You can upload a barcode photo or type the digits below.';
          setCameraError(msg);
          setCameraOn(false);
        }
      }
    };

    void start();
    return () => {
      cancelled = true;
      reader?.reset();
      readerRef.current = null;
    };
  }, [cameraOn]);

  const stopCamera = () => {
    setCameraOn(false);
    readerRef.current?.reset();
  };

  const runBarcodeLookup = async (code: string) => {
    setError(null);
    setBusy(true);
    setSelected(null);
    try {
      const p = await lookupBarcode(code);
      if (!p) setError('Barcode not found in Open Food Facts or USDA. Try searching by product name or Label Check.');
      else {
        setSelected(p);
        setServingInput('');
      }
    } catch {
      setError('Could not reach barcode database. Try searching by name instead.');
    } finally {
      setBusy(false);
    }
  };

  const doLookup = async (e?: React.FormEvent) => {
    e?.preventDefault();
    await runBarcodeLookup(barcode);
  };

  const decodeBarcodeFromImage = async (file: File | undefined) => {
    if (!file) return;
    setCameraError(null);
    setError(null);
    setBusy(true);
    const url = URL.createObjectURL(file);
    try {
      const { BrowserMultiFormatReader: ReaderCls } = await import('@zxing/library');
      const reader = new ReaderCls();
      const res = await reader.decodeFromImageUrl(url);
      const text = res.getText().replace(/\D/g, '');
      if (text.length >= 6) {
        setBarcode(text);
        await runBarcodeLookup(text);
      } else {
        setError('Could not read a valid numeric barcode from that photo.');
      }
    } catch {
      setError('No barcode detected in that image. Try cropping closer to the barcode lines or type the number.');
    } finally {
      URL.revokeObjectURL(url);
      setBusy(false);
    }
  };

  const doSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setError(null);
    setBusy(true);
    setSelected(null);
    if (query.trim() && category !== 'all') {
      setCategory('all');
    }
    try {
      const out = await searchProducts(query, 'all');
      setResults(out.results);
      setSourcesUsed(out.sourcesUsed);
      if (!out.results.length) {
        setError('No products matched globally. Try a shorter keyword or enter it in Manual.');
      }
    } catch {
      setError('Search failed. Try another query.');
    } finally {
      setBusy(false);
    }
  };

  const buildManualProduct = (): FoodProduct | null => {
    const name = mName.trim().slice(0, 120);
    const cal = parseFloat(mCal);
    const g = mGrams.trim() === '' ? 100 : parseFloat(mGrams);
    if (!name || !Number.isFinite(cal) || cal < 0 || cal > 20000 || !Number.isFinite(g) || g <= 0 || g > 10000) {
      return null;
    }
    const num = (v: string, max = 2000) => {
      const n = parseFloat(v);
      return Number.isFinite(n) && n >= 0 ? Math.min(max, n) : 0;
    };
    const sugar = num(mSugar);
    const fiber = num(mFiber, 500);
    const protein = num(mProtein);
    const sodium = num(mSodium, 50000);
    const safetyGrade = sugar > 20 || sodium > 650 ? 'D' : protein >= 15 || fiber >= 5 ? 'A' : 'B';

    return {
      name,
      brand: mBrand.trim() || null,
      barcode: `manual-${Date.now()}`,
      servingG: g,
      servingLabel: `${g}g`,
      source: 'Manual',
      perServing: {
        calories: Math.round(cal),
        protein,
        carbs: num(mCarbs),
        fat: num(mFat),
        fiber,
        sugar,
        sodium,
      },
      nutriScore: null,
      additives: [],
      safetyGrade,
      safetyNotes: ['Custom / homemade meal entry'],
      image: null,
    };
  };

  const doManual = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const p = buildManualProduct();
    if (!p) {
      setError('Enter at least a food name and calories for the portion.');
      return;
    }
    setSelected(p);
    setServingInput('');
  };

  const selectedScaled = selected
    ? (() => {
        const g = parseFloat(servingInput);
        const targetG = Number.isFinite(g) && g > 0 ? g : selected.servingG;
        const factor = targetG / Math.max(1, selected.servingG);
        return {
          ...selected,
          servingG: Math.round(targetG),
          perServing: {
            calories: Math.round(selected.perServing.calories * factor),
            protein: Math.round(selected.perServing.protein * factor * 10) / 10,
            carbs: Math.round(selected.perServing.carbs * factor * 10) / 10,
            fat: Math.round(selected.perServing.fat * factor * 10) / 10,
            fiber: Math.round(selected.perServing.fiber * factor * 10) / 10,
            sugar: Math.round(selected.perServing.sugar * factor * 10) / 10,
            sodium: Math.round(selected.perServing.sodium * factor),
          },
        };
      })()
    : null;

  const saveMeal = (product: FoodProduct) => {
    if (!userId) return;
    const isFirstMeal = getMeals(userId).length === 0;
    const isLocalBarcode =
      product.barcode.startsWith('local-') ||
      product.barcode.startsWith('manual-') ||
      product.barcode.startsWith('usda-');

    const created = addMeal({
      user_id: userId,
      name: product.name,
      brand: product.brand,
      barcode: isLocalBarcode ? null : product.barcode,
      meal_type: mealType,
      serving_g: product.servingG,
      calories: product.perServing.calories,
      protein_g: product.perServing.protein,
      carbs_g: product.perServing.carbs,
      fat_g: product.perServing.fat,
      fiber_g: product.perServing.fiber,
      sugar_g: product.perServing.sugar,
      sodium_mg: product.perServing.sodium,
      nutri_score: product.nutriScore,
      safety_grade: product.safetyGrade,
      additives_count: product.additives.length,
      additives: product.additives,
      safety_notes: product.safetyNotes,
    });
    void syncAddMealToServer(created);
    if (isFirstMeal) trackLifecycleEvent('first_meal_logged');
    setSaved(true);
    setSelected(null);
    setServingInput('');
    setSavedFoodNotice(null);
    setTimeout(() => setSaved(false), 3000);
  };

  const handleSaveFavoriteFood = async (product: FoodProduct) => {
    setSavedFoodNotice(null);
    try {
      const res = await fetch('/api/data?resource=saved-foods', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: product.name,
          brand: product.brand,
          serving_g: product.servingG,
          calories: product.perServing.calories,
          protein_g: product.perServing.protein,
          carbs_g: product.perServing.carbs,
          fat_g: product.perServing.fat,
          fiber_g: product.perServing.fiber,
          sugar_g: product.perServing.sugar,
          sodium_mg: product.perServing.sodium,
          safety_grade: product.safetyGrade,
        }),
      });
      if (res.status === 403) {
        setSavedFoodNotice('Saving custom foods is a Pro feature.');
        onOpenPricing?.();
        return;
      }
      if (!res.ok) {
        const d = (await res.json()) as { error?: string };
        setSavedFoodNotice(d.error || 'Could not save food.');
        return;
      }
      setSavedFoodNotice('Saved to your Pro foods library.');
    } catch {
      setSavedFoodNotice('Could not reach server to save food.');
    }
  };

  const TABS: { id: Tab; label: string; icon: typeof Barcode }[] = [
    { id: 'search', label: 'Food Search', icon: Search },
    { id: 'barcode', label: 'Barcode', icon: Barcode },
    { id: 'manual', label: 'Manual', icon: PenLine },
  ];

  const selectedMissing = new Set((selectedScaled?.missingNutrients ?? []).map((n) => n.toLowerCase()));

  const manualFields: {
    id: string;
    label: string;
    value: string;
    set: (v: string) => void;
    placeholder?: string;
    required?: boolean;
    span?: string;
    numeric?: boolean;
  }[] = [
    { id: 'manual-name', label: 'Food name *', value: mName, set: setMName, placeholder: 'Homemade Dal & Rice', required: true, span: 'col-span-2 sm:col-span-2' },
    { id: 'manual-brand', label: 'Brand / source', value: mBrand, set: setMBrand, placeholder: 'Home cooked', span: 'col-span-2 sm:col-span-1' },
    { id: 'manual-grams', label: 'Portion (g / ml)', value: mGrams, set: setMGrams, numeric: true },
    { id: 'manual-cal', label: 'Calories (kcal) *', value: mCal, set: setMCal, placeholder: '320', required: true, numeric: true },
    { id: 'manual-protein', label: 'Protein (g)', value: mProtein, set: setMProtein, placeholder: '14', numeric: true },
    { id: 'manual-carbs', label: 'Carbs (g)', value: mCarbs, set: setMCarbs, placeholder: '42', numeric: true },
    { id: 'manual-fat', label: 'Fat (g)', value: mFat, set: setMFat, placeholder: '8', numeric: true },
    { id: 'manual-fiber', label: 'Fiber (g)', value: mFiber, set: setMFiber, placeholder: '6', numeric: true },
    { id: 'manual-sugar', label: 'Sugar (g)', value: mSugar, set: setMSugar, placeholder: '3', numeric: true },
    { id: 'manual-sodium', label: 'Sodium (mg)', value: mSodium, set: setMSodium, placeholder: '250', numeric: true },
  ];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        eyebrow="Food logging"
        icon={Utensils}
        title="Add & Inspect Food"
        description="Search local verified foods, Open Food Facts, and USDA FoodData Central — then inspect grades, portions, and product guidance."
        actions={
          onNavigate ? (
            <Button
              type="button"
              variant="brandSoft"
              size="sm"
              onClick={() => onNavigate('label')}
              leftIcon={<ScanLine className="h-3.5 w-3.5" />}
            >
              Scan Nutrition Label
            </Button>
          ) : undefined
        }
      />

      {/* Mode Switch */}
      <Segmented<Tab>
        ariaLabel="Food entry mode"
        value={tab}
        onChange={(next) => {
          setTab(next);
          setError(null);
          stopCamera();
        }}
        options={TABS.map((t) => ({
          value: t.id,
          label: (
            <>
              <t.icon className="h-4 w-4" /> {t.label}
            </>
          ),
        }))}
      />

      <AnimatePresence mode="wait">
        {tab === 'search' && (
          <motion.div
            key="search"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            className="space-y-3.5"
          >
            <form onSubmit={doSearch} className="relative" role="search">
              <label htmlFor="food-search" className="sr-only">
                Search for a food or drink
              </label>
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
              <input
                id="food-search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (selected) setSelected(null);
                }}
                placeholder="Search for any food or drink worldwide…"
                className="field h-12 rounded-2xl pl-11 pr-28 text-sm shadow-card"
              />
              <Button
                type="submit"
                size="md"
                loading={busy}
                className="absolute right-1.5 top-1/2 h-9 -translate-y-1/2 px-4"
              >
                Search
              </Button>
            </form>

            <div className="flex flex-wrap items-center gap-2">
              <div className="no-scrollbar -mx-1 flex max-w-full items-center gap-1.5 overflow-x-auto px-1 py-1" role="group" aria-label="Food categories">
                {CATEGORIES.map((c) => {
                  const active = category === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setQuery('');
                        setSelected(null);
                        setError(null);
                        setCategory(c.id);
                      }}
                      className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-primary bg-primary text-primary-ink shadow-card'
                          : 'border-line bg-surface text-ink2 hover:border-primary-soft2 hover:text-ink'
                      }`}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>
              {sourcesUsed.length > 0 && (
                <Badge tone="outline" className="ml-auto">
                  <Globe className="h-3 w-3" /> {sourcesUsed.join(' · ')}
                </Badge>
              )}
            </div>
          </motion.div>
        )}

        {tab === 'barcode' && (
          <motion.div
            key="barcode"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            className="space-y-4"
          >
            <Card className="overflow-hidden">
              {cameraOn ? (
                <div className="relative bg-black">
                  <video ref={videoRef} className="aspect-[4/3] w-full object-cover" muted playsInline />
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="h-1/3 w-3/4 rounded-2xl border-2 border-[#c4b2ff] shadow-[0_0_0_9999px_rgba(9,5,17,0.62)]" />
                  </div>
                  <p className="absolute inset-x-0 bottom-0 bg-black/70 py-2 text-center text-xs font-medium text-white">
                    Align the barcode inside the frame
                  </p>
                  <button
                    type="button"
                    onClick={stopCamera}
                    aria-label="Stop barcode camera"
                    className="absolute right-3 top-3 inline-flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface/95 text-ink shadow-card transition hover:bg-surface2"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <div className="grid divide-y divide-line sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                  <button
                    type="button"
                    onClick={() => {
                      setCameraError(null);
                      setCameraOn(true);
                    }}
                    className="flex flex-col items-center gap-1.5 px-4 py-8 text-ink2 transition-colors hover:bg-primary-soft/60 hover:text-primary-text"
                  >
                    <span className="mb-1 flex h-12 w-12 items-center justify-center rounded-2xl border border-primary-soft2 bg-primary-soft text-primary-text">
                      <Camera className="h-6 w-6" />
                    </span>
                    <span className="text-sm font-bold">Scan with Live Camera</span>
                    <span className="text-xs text-muted">EAN-13, UPC-A, Code 128</span>
                  </button>
                  <label className="flex cursor-pointer flex-col items-center gap-1.5 px-4 py-8 text-ink2 transition-colors hover:bg-info-soft/60 hover:text-info-text focus-within:ring-2 focus-within:ring-inset focus-within:ring-primary">
                    <span className="mb-1 flex h-12 w-12 items-center justify-center rounded-2xl border border-info-line bg-info-soft text-info-text">
                      <Upload className="h-6 w-6" />
                    </span>
                    <span className="text-sm font-bold">Upload Barcode Photo</span>
                    <span className="text-xs text-muted">Great for desktop or saved images</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(e) => void decodeBarcodeFromImage(e.target.files?.[0])}
                    />
                  </label>
                </div>
              )}
            </Card>

            {cameraError && <Alert tone="warning">{cameraError}</Alert>}

            <form onSubmit={doLookup} className="relative">
              <label htmlFor="barcode-input" className="sr-only">
                Barcode number
              </label>
              <Barcode className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" />
              <input
                id="barcode-input"
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
                inputMode="numeric"
                placeholder="Or enter barcode digits (e.g. 3017620422003)"
                className="field h-12 rounded-2xl pl-11 pr-24 text-sm shadow-card"
              />
              <Button
                type="submit"
                size="md"
                loading={busy}
                disabled={busy || !barcode.trim()}
                className="absolute right-1.5 top-1/2 h-9 -translate-y-1/2 px-4"
              >
                Lookup
              </Button>
            </form>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
              <span className="font-medium">Try a test barcode:</span>
              {[
                { label: 'Nutella (3017620422003)', code: '3017620422003' },
                { label: 'Coca-Cola (5449000000996)', code: '5449000000996' },
              ].map((s) => (
                <button
                  key={s.code}
                  type="button"
                  onClick={() => {
                    setBarcode(s.code);
                    void runBarcodeLookup(s.code);
                  }}
                  className="rounded-full border border-line bg-surface px-2.5 py-1 text-xs font-semibold text-primary-text transition-colors hover:border-primary-soft2 hover:bg-primary-soft"
                >
                  {s.label}
                </button>
              ))}
            </div>
          </motion.div>
        )}

        {tab === 'manual' && (
          <motion.form
            key="manual"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            onSubmit={doManual}
            className="card space-y-5 p-5 sm:p-6"
          >
            <div className="flex items-start gap-2.5 rounded-2xl border border-line bg-surface2 px-3.5 py-3 text-xs leading-relaxed text-muted">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary-text" />
              <p>
                Enter any home-cooked meal or packet numbers to generate an instant safety grade and tailored product
                guidance cards. Everything is logged as a manual estimate.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {manualFields.map((f) => (
                <div key={f.id} className={f.span ?? ''}>
                  <label htmlFor={f.id} className="field-label">
                    {f.label}
                  </label>
                  <input
                    id={f.id}
                    value={f.value}
                    onChange={(e) => f.set(e.target.value)}
                    placeholder={f.placeholder}
                    required={f.required}
                    inputMode={f.numeric ? 'decimal' : undefined}
                    className="field"
                  />
                </div>
              ))}
            </div>
            <Button
              type="submit"
              fullWidth
              leftIcon={<CheckCircle2 className="h-4 w-4" />}
              className="sm:w-auto"
            >
              Inspect &amp; Get Product Instructions
            </Button>
          </motion.form>
        )}
      </AnimatePresence>

      {error && (
        <Alert tone="danger" role="alert">
          {error}
        </Alert>
      )}
      {saved && (
        <Alert tone="success" role="status" icon={<CheckCircle2 className="h-4 w-4" />}>
          <span className="font-semibold">Meal logged to Today&apos;s Dashboard!</span>
        </Alert>
      )}

      {/* Selected Product View + Product Instruction Cards */}
      <AnimatePresence>
        {selected && selectedScaled && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            transition={{ duration: 0.2 }}
            className="space-y-4"
          >
            <Card className="space-y-5 p-5 shadow-soft sm:p-6" aria-label="Selected product details">
              {/* Product header */}
              <div className="flex items-start gap-3.5">
                {sanitizeImageUrl(selected.image) ? (
                  <img
                    src={sanitizeImageUrl(selected.image)!}
                    alt=""
                    className="h-16 w-16 shrink-0 rounded-2xl border border-line object-cover"
                  />
                ) : (
                  <span className="hidden h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-line bg-surface2 text-muted sm:inline-flex">
                    <Utensils className="h-6 w-6" />
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-lg font-extrabold leading-snug text-ink sm:text-xl">{selected.name}</h2>
                    <Badge tone={sourceMeta(selected).tone}>{sourceMeta(selected).label}</Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-muted">
                    {selected.brand ?? 'Generic'} · Base serving: {selected.servingLabel || `${selected.servingG}g`}
                    {selected.source ? ` · ${selected.source}` : ''}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-faint">{sourceMeta(selected).detail}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span
                    title={`Safety grade ${selected.safetyGrade}`}
                    className={`flex h-11 w-11 items-center justify-center rounded-xl border text-lg font-extrabold ${
                      GRADE_COLORS[selected.safetyGrade]
                    }`}
                  >
                    {selected.safetyGrade}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    aria-label="Close product details"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface text-muted transition-colors hover:bg-surface2 hover:text-ink"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Serving scaler */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="serving-input" className="text-xs font-semibold text-ink2">
                    Portion eaten <span className="font-bold text-ink">({selectedScaled.servingG}g)</span>
                  </label>
                  <div className="flex gap-1.5" role="group" aria-label="Quick portion multipliers">
                    {[0.5, 1, 1.5, 2].map((mult) => (
                      <button
                        key={mult}
                        type="button"
                        onClick={() => setServingInput(String(Math.round(selected.servingG * mult)))}
                        aria-label={`${mult}× portion (${Math.round(selected.servingG * mult)} g)`}
                        className="rounded-lg border border-line bg-surface2 px-2.5 py-1 text-xs font-bold text-ink2 transition-colors hover:border-primary-soft2 hover:bg-primary-soft hover:text-primary-text"
                      >
                        {mult}×
                      </button>
                    ))}
                  </div>
                </div>
                <div className="relative">
                  <input
                    id="serving-input"
                    value={servingInput}
                    onChange={(e) => setServingInput(e.target.value)}
                    inputMode="decimal"
                    placeholder={`Custom grams / ml (default ${selected.servingG})`}
                    className="field pr-10"
                  />
                  {servingInput && (
                    <button
                      type="button"
                      onClick={() => setServingInput('')}
                      aria-label="Reset portion to default serving"
                      className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted transition-colors hover:text-ink"
                    >
                      <RotateCcw className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Macro grid with unavailable-field distinction */}
              <div className="grid grid-cols-3 gap-2 text-center sm:grid-cols-7">
                {(
                  [
                    ['kcal', 'calories', `${selectedScaled.perServing.calories}`],
                    ['protein', 'protein', `${selectedScaled.perServing.protein}g`],
                    ['carbs', 'carbs', `${selectedScaled.perServing.carbs}g`],
                    ['fat', 'fat', `${selectedScaled.perServing.fat}g`],
                    ['fiber', 'fiber', `${selectedScaled.perServing.fiber}g`],
                    ['sugar', 'sugar', `${selectedScaled.perServing.sugar}g`],
                    ['sodium', 'sodium', `${selectedScaled.perServing.sodium}mg`],
                  ] as const
                ).map(([label, key, value]) => {
                  const unavailable = selectedMissing.has(key);
                  return (
                    <div
                      key={label}
                      className={`rounded-xl border px-1.5 py-2.5 ${
                        unavailable
                          ? 'border-warn-line bg-warn-soft text-warn-text'
                          : 'border-line bg-surface2 text-ink'
                      }`}
                      title={unavailable ? 'Not reported by source — treated as 0 in totals' : undefined}
                    >
                      <p className="font-display text-sm font-extrabold tabular-nums">{unavailable ? '—' : value}</p>
                      <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-wide opacity-75">
                        {unavailable ? `${label} n/a` : label}
                      </p>
                    </div>
                  );
                })}
              </div>

              {/* Estimation & missing nutrient disclosure */}
              {(selected.missingNutrients?.length ?? 0) > 0 && (
                <Alert tone="warning" icon={<Info className="h-4 w-4" />}>
                  <strong className="font-bold">Estimated nutrition data.</strong>{' '}
                  {(selected.missingNutrients ?? []).join(', ')} not reported by {selected.source} — marked unavailable
                  above and treated as 0 in totals. Verify the label before relying on these values.
                </Alert>
              )}
              {selected.isEstimated && (selected.missingNutrients?.length ?? 0) === 0 && (
                <Alert tone="warning" icon={<Info className="h-4 w-4" />}>
                  <strong className="font-bold">Estimated values.</strong> This entry from {selected.source} may vary by
                  recipe, preparation, or brand. Check packaging for accuracy.
                </Alert>
              )}
              {!selected.isEstimated && (selected.missingNutrients?.length ?? 0) === 0 && selected.source === 'Label Scan' && (
                <Alert tone="info" icon={<Info className="h-4 w-4" />}>
                  Extracted from your label photo with on-device OCR. Double-check the editable numbers before logging.
                </Alert>
              )}

              {/* Meal type & Log CTA */}
              <div className="grid gap-3 border-t border-line pt-4 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end">
                <div>
                  <p id="log-as-label" className="field-label">Log as</p>
                  <div className="grid grid-cols-4 gap-1.5" role="group" aria-labelledby="log-as-label">
                    {MEAL_TYPES.map((mt) => {
                      const active = mealType === mt.id;
                      return (
                        <button
                          key={mt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setMealType(mt.id)}
                          className={`rounded-xl border py-2 text-xs font-bold transition-colors ${
                            active
                              ? 'border-primary bg-primary text-primary-ink shadow-card'
                              : 'border-line bg-surface2 text-ink2 hover:border-line2 hover:bg-surface3'
                          }`}
                        >
                          {mt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => void handleSaveFavoriteFood(selectedScaled)}
                  leftIcon={<Bookmark className="h-3.5 w-3.5" />}
                  title="Save to Pro Foods Library"
                  className="w-full sm:w-auto"
                >
                  Save (Pro)
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => saveMeal(selectedScaled)}
                  leftIcon={<Plus className="h-4 w-4" />}
                  className="w-full sm:w-auto"
                >
                  Log Meal
                </Button>
              </div>
              {savedFoodNotice && (
                <Alert tone={savedFoodNotice.startsWith('Saved') ? 'success' : 'info'}>{savedFoodNotice}</Alert>
              )}
            </Card>

            {/* Product-Specific Instruction Cards */}
            <ProductInstructionCards product={selectedScaled} profile={profile} />

            {/* Post-Meal Movement Card */}
            <ExerciseSuggestion product={selectedScaled} trackType={profile?.track_type ?? 'no_gym'} />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Search loading skeletons */}
      {tab === 'search' && busy && !selected && (
        <div className="space-y-2.5" aria-busy="true" aria-live="polite">
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-muted">Searching foods…</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-3.5">
                <div className="skeleton h-12 w-12 shrink-0 rounded-xl" />
                <div className="flex-1 space-y-2">
                  <div className="skeleton h-3.5 w-3/4 rounded-full" />
                  <div className="skeleton h-3 w-1/2 rounded-full" />
                  <div className="skeleton h-2.5 w-2/3 rounded-full" />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search Results */}
      {tab === 'search' && results.length > 0 && !selected && !busy && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-muted">
              {query.trim() ? `Matches (${results.length})` : `${CATEGORIES.find((c) => c.id === category)?.label || 'Filtered'} Foods`}
            </p>
            <span className="text-[11px] text-faint">Tap a food to inspect portions &amp; guidance</span>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {results.map((r, idx) => {
              const meta = sourceMeta(r);
              const img = sanitizeImageUrl(r.image);
              return (
                <li key={`${r.barcode}-${idx}`}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(r);
                      setServingInput('');
                    }}
                    className="flex h-full w-full items-start gap-3 rounded-2xl border border-line bg-surface px-3.5 py-3.5 text-left shadow-card transition-all hover:border-primary-soft2 hover:shadow-soft focus-visible:border-primary"
                  >
                    {img ? (
                      <img src={img} alt="" className="h-12 w-12 shrink-0 rounded-xl border border-line object-cover" />
                    ) : (
                      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-line bg-surface2 text-muted">
                        <Utensils className="h-5 w-5" />
                      </span>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="line-clamp-2 text-sm font-bold leading-snug text-ink">{r.name}</p>
                        <span
                          title={`Safety grade ${r.safetyGrade}`}
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border text-xs font-extrabold ${
                            GRADE_COLORS[r.safetyGrade]
                          }`}
                        >
                          {r.safetyGrade}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-muted">
                        {r.brand ?? 'Generic'} · <span className="font-semibold text-ink">{r.perServing.calories} kcal</span> / {r.servingLabel || `${r.servingG}g`}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                        <span className="text-[11px] font-medium tabular-nums text-muted">
                          P {r.perServing.protein}g · C {r.perServing.carbs}g · F {r.perServing.fat}g
                        </span>
                      </div>
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Search empty states */}
      {tab === 'search' && !busy && results.length === 0 && !selected && !error && (
        <div className="space-y-4">
          {!query.trim() && category === 'all' ? (
            <EmptyState
              icon={Search}
              title="Find your next meal"
              description="Search a dish or brand above, browse a category, or switch to barcode scanning or manual entry. Results show data provenance, safety grade, and per-serving macros."
              action={
                <>
                  <Button type="button" size="sm" variant="secondary" onClick={() => setTab('barcode')} leftIcon={<Barcode className="h-3.5 w-3.5" />}>
                    Scan barcode
                  </Button>
                  <Button type="button" size="sm" variant="secondary" onClick={() => setTab('manual')} leftIcon={<PenLine className="h-3.5 w-3.5" />}>
                    Enter manually
                  </Button>
                </>
              }
            />
          ) : (
            <EmptyState
              icon={Search}
              title="No matching foods yet"
              description="Try a shorter or more general keyword, pick another category, or add this food manually with your own nutrition numbers."
              action={
                <Button type="button" size="sm" variant="secondary" onClick={() => setTab('manual')} leftIcon={<PenLine className="h-3.5 w-3.5" />}>
                  Enter manually
                </Button>
              }
            />
          )}
          {!query.trim() && category === 'all' && <HealthyKeyPoints compact />}
        </div>
      )}
    </div>
  );
}
