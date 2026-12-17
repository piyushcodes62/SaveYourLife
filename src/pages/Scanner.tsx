import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Barcode, Search, Loader2, Plus, CheckCircle2, Camera, PenLine, X, RotateCcw,
  Upload, ScanLine, Globe,
} from 'lucide-react';
import { lookupBarcode, sanitizeImageUrl, searchProducts, GRADE_COLORS } from '@/lib/food';
import type { FoodCategory } from '@/lib/foodDb';
import { addMeal } from '@/lib/storage';
import { useAuth } from '@/lib/auth';
import type { FoodProduct, MealType } from '@/lib/types';
import ExerciseSuggestion from '@/components/ExerciseSuggestion';
import ProductInstructionCards from '@/components/ProductInstructionCards';
import HealthyKeyPoints from '@/components/HealthyKeyPoints';
import { BrowserMultiFormatReader, NotFoundException } from '@zxing/library';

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

export default function Scanner({ onNavigate }: { onNavigate?: (tab: string) => void }) {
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
        const out = await searchProducts('', category);
        if (active) {
          setResults(out.results);
          setSourcesUsed(out.sourcesUsed);
          setError(null);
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

  // Barcode camera lifecycle
  useEffect(() => {
    if (!cameraOn) return;
    let cancelled = false;
    const reader = new BrowserMultiFormatReader();
    readerRef.current = reader;

    const start = async () => {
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
              reader.reset();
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
      reader.reset();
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
      const reader = new BrowserMultiFormatReader();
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
    const isLocalBarcode =
      product.barcode.startsWith('local-') ||
      product.barcode.startsWith('manual-') ||
      product.barcode.startsWith('usda-');

    addMeal({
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
    setSaved(true);
    setSelected(null);
    setServingInput('');
    setTimeout(() => setSaved(false), 3000);
  };

  const TABS: { id: Tab; label: string; icon: typeof Barcode }[] = [
    { id: 'search', label: 'Food Search', icon: Search },
    { id: 'barcode', label: 'Barcode', icon: Barcode },
    { id: 'manual', label: 'Manual', icon: PenLine },
  ];

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl sm:text-3xl font-display font-bold text-slate-900">Add & Inspect Food</h1>
          <p className="text-sm text-slate-500">
            Searches Local Verified foods + Open Food Facts + USDA FoodData Central simultaneously.
          </p>
        </div>
        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('label')}
            className="self-start inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 px-3 py-2 rounded-xl transition"
          >
            <ScanLine className="w-3.5 h-3.5" /> Scan Nutrition Label
          </button>
        )}
      </div>

      {/* Mode Switch */}
      <div className="flex p-1 rounded-xl bg-slate-100 border border-slate-200/80">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => {
              setTab(t.id);
              setError(null);
              stopCamera();
            }}
            className={`relative flex-1 py-2.5 text-sm font-semibold rounded-lg transition-colors ${
              tab === t.id ? 'text-slate-900' : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            {tab === t.id && (
              <motion.span
                layoutId="scan-tab"
                className="absolute inset-0 rounded-lg bg-white shadow-sm"
                transition={{ type: 'spring', bounce: 0.2, duration: 0.45 }}
              />
            )}
            <span className="relative flex items-center justify-center gap-2">
              <t.icon className="w-4 h-4" /> {t.label}
            </span>
          </button>
        ))}
      </div>

      <AnimatePresence mode="wait">
        {tab === 'search' && (
          <motion.div
            key="search"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="space-y-3"
          >
            <form onSubmit={doSearch} className="relative">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (selected) setSelected(null);
                }}
                placeholder="Search for any food or drink worldwide…"
                className="w-full bg-white border border-slate-200 rounded-2xl pl-11 pr-24 py-3.5 text-sm text-slate-900 placeholder:text-slate-400 shadow-card focus:outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15"
              />
              <button
                type="submit"
                disabled={busy}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold text-sm px-4 py-2 rounded-xl transition"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Search'}
              </button>
            </form>

            <div className="flex flex-wrap items-center gap-1.5">
              {CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setQuery('');
                    setSelected(null);
                    setError(null);
                    setCategory(c.id);
                  }}
                  className={`text-xs font-semibold px-3 py-1.5 rounded-full border transition ${
                    category === c.id
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-400'
                  }`}
                >
                  {c.label}
                </button>
              ))}
              {sourcesUsed.length > 0 && (
                <span className="ml-auto text-[11px] text-slate-400 flex items-center gap-1">
                  <Globe className="w-3 h-3" /> {sourcesUsed.join(' · ')}
                </span>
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
            className="space-y-4"
          >
            <div className="rounded-2xl overflow-hidden border border-slate-200 bg-white shadow-card">
              {cameraOn ? (
                <div className="relative bg-slate-900">
                  <video ref={videoRef} className="w-full aspect-[4/3] object-cover" muted playsInline />
                  <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                    <div className="w-3/4 h-1/3 border-2 border-emerald-400 rounded-xl shadow-[0_0_0_9999px_rgba(15,23,42,0.45)]" />
                  </div>
                  <p className="absolute bottom-2 inset-x-0 text-center text-xs text-white bg-slate-900/70 py-1.5">
                    Align the barcode inside the green frame
                  </p>
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="absolute top-3 right-3 bg-white/90 hover:bg-white text-slate-900 rounded-lg p-2 shadow"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setCameraError(null);
                      setCameraOn(true);
                    }}
                    className="flex flex-col items-center gap-2 py-8 px-4 text-slate-700 hover:bg-emerald-50/60 hover:text-emerald-800 transition"
                  >
                    <Camera className="w-7 h-7 text-emerald-600" />
                    <span className="text-sm font-bold">Scan with Live Camera</span>
                    <span className="text-xs text-slate-500">EAN-13, UPC-A, Code 128</span>
                  </button>
                  <label className="flex flex-col items-center gap-2 py-8 px-4 text-slate-700 hover:bg-sky-50/60 hover:text-sky-800 cursor-pointer transition">
                    <Upload className="w-7 h-7 text-sky-600" />
                    <span className="text-sm font-bold">Upload Barcode Photo</span>
                    <span className="text-xs text-slate-500">Great for desktop or saved images</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(e) => void decodeBarcodeFromImage(e.target.files?.[0])}
                    />
                  </label>
                </div>
              )}
            </div>

            {cameraError && (
              <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5">
                {cameraError}
              </p>
            )}

            <form onSubmit={doLookup} className="relative">
              <Barcode className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
              <input
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
                inputMode="numeric"
                placeholder="Or enter barcode digits (e.g. 3017620422003)"
                className="w-full bg-white border border-slate-200 rounded-2xl pl-11 pr-24 py-3.5 text-sm shadow-card focus:outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                disabled={busy || !barcode.trim()}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold text-sm px-4 py-2 rounded-xl transition"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Lookup'}
              </button>
            </form>
            <div className="flex flex-wrap gap-2 text-xs text-slate-500">
              <span>Test barcode:</span>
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
                  className="text-emerald-700 font-semibold hover:underline"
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
            onSubmit={doManual}
            className="space-y-4 bg-white border border-slate-200 rounded-3xl p-5 shadow-card"
          >
            <p className="text-xs text-slate-500">
              Enter any home-cooked meal or packet numbers to generate instant grade & product guidance cards.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <label className="col-span-2 sm:col-span-1 block">
                <span className="text-xs font-semibold text-slate-600">Food name *</span>
                <input
                  value={mName}
                  onChange={(e) => setMName(e.target.value)}
                  placeholder="Homemade Dal & Rice"
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm"
                />
              </label>
              <label className="col-span-2 sm:col-span-1 block">
                <span className="text-xs font-semibold text-slate-600">Brand / Source</span>
                <input
                  value={mBrand}
                  onChange={(e) => setMBrand(e.target.value)}
                  placeholder="Home cooked"
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-slate-600">Portion (g / ml)</span>
                <input
                  value={mGrams}
                  onChange={(e) => setMGrams(e.target.value)}
                  inputMode="decimal"
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-slate-600">Calories (kcal) *</span>
                <input
                  value={mCal}
                  onChange={(e) => setMCal(e.target.value)}
                  inputMode="decimal"
                  placeholder="320"
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-slate-600">Protein (g)</span>
                <input
                  value={mProtein}
                  onChange={(e) => setMProtein(e.target.value)}
                  inputMode="decimal"
                  placeholder="14"
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-slate-600">Carbs (g)</span>
                <input
                  value={mCarbs}
                  onChange={(e) => setMCarbs(e.target.value)}
                  inputMode="decimal"
                  placeholder="42"
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-slate-600">Fat (g)</span>
                <input
                  value={mFat}
                  onChange={(e) => setMFat(e.target.value)}
                  inputMode="decimal"
                  placeholder="8"
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-slate-600">Fiber (g)</span>
                <input
                  value={mFiber}
                  onChange={(e) => setMFiber(e.target.value)}
                  inputMode="decimal"
                  placeholder="6"
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-slate-600">Sugar (g)</span>
                <input
                  value={mSugar}
                  onChange={(e) => setMSugar(e.target.value)}
                  inputMode="decimal"
                  placeholder="3"
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm"
                />
              </label>
              <label className="block">
                <span className="text-xs font-semibold text-slate-600">Sodium (mg)</span>
                <input
                  value={mSodium}
                  onChange={(e) => setMSodium(e.target.value)}
                  inputMode="decimal"
                  placeholder="250"
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2.5 text-sm"
                />
              </label>
            </div>
            <button
              type="submit"
              className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-3 rounded-xl transition text-sm flex items-center justify-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" /> Inspect & Get Product Instructions
            </button>
          </motion.form>
        )}
      </AnimatePresence>

      {error && (
        <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-2.5">{error}</p>
      )}
      {saved && (
        <p className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 flex items-center gap-2 font-semibold">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" /> Meal logged to Today&apos;s Dashboard!
        </p>
      )}

      {/* Selected Product View + Product Instruction Cards */}
      <AnimatePresence>
        {selected && selectedScaled && (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 12 }}
            className="space-y-4"
          >
            <div className="bg-white border border-slate-200 rounded-3xl p-6 space-y-5 shadow-soft">
              <div className="flex items-start gap-4">
                {sanitizeImageUrl(selected.image) ? (
                  <img src={sanitizeImageUrl(selected.image)!} alt="" className="w-16 h-16 rounded-2xl object-cover border border-slate-200" />
                ) : null}
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display font-bold text-xl text-slate-900">{selected.name}</h2>
                    {selected.source && (
                      <span className="text-[10px] font-bold uppercase tracking-wider bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">
                        {selected.source}
                      </span>
                    )}
                  </div>
                  <p className="text-sm text-slate-500 mt-0.5">
                    {selected.brand ?? 'Generic'} · Base serving: {selected.servingLabel || `${selected.servingG}g`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`w-11 h-11 rounded-xl border flex items-center justify-center text-lg font-extrabold ${
                      GRADE_COLORS[selected.safetyGrade]
                    }`}
                  >
                    {selected.safetyGrade}
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelected(null)}
                    className="p-2 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Serving scaler */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-600">
                    Portion eaten ({selectedScaled.servingG}g)
                  </span>
                  <div className="flex gap-1.5">
                    {[0.5, 1, 1.5, 2].map((mult) => (
                      <button
                        key={mult}
                        type="button"
                        onClick={() => setServingInput(String(Math.round(selected.servingG * mult)))}
                        className="text-xs font-bold px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-100 hover:text-emerald-800 text-slate-700 transition"
                      >
                        {mult}×
                      </button>
                    ))}
                  </div>
                </div>
                <div className="relative">
                  <input
                    value={servingInput}
                    onChange={(e) => setServingInput(e.target.value)}
                    inputMode="decimal"
                    placeholder={`Custom grams / ml (default ${selected.servingG})`}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:bg-white focus:border-emerald-500"
                  />
                  {servingInput && (
                    <button
                      type="button"
                      onClick={() => setServingInput('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Macro grid */}
              <div className="grid grid-cols-3 sm:grid-cols-7 gap-2 text-center">
                {[
                  ['kcal', selectedScaled.perServing.calories],
                  ['protein', `${selectedScaled.perServing.protein}g`],
                  ['carbs', `${selectedScaled.perServing.carbs}g`],
                  ['fat', `${selectedScaled.perServing.fat}g`],
                  ['fiber', `${selectedScaled.perServing.fiber}g`],
                  ['sugar', `${selectedScaled.perServing.sugar}g`],
                  ['sodium', `${selectedScaled.perServing.sodium}mg`],
                ].map(([k, v]) => (
                  <div key={k as string} className="bg-slate-50 border border-slate-200/70 rounded-xl py-2.5">
                    <p className="text-sm font-extrabold tabular-nums text-slate-900">{v}</p>
                    <p className="text-[10px] text-slate-500 uppercase tracking-wide font-semibold">{k}</p>
                  </div>
                ))}
              </div>

              {/* Meal type & Log CTA */}
              <div className="grid sm:grid-cols-[1fr_auto] gap-3 items-end pt-1">
                <div>
                  <p className="text-xs font-semibold text-slate-600 mb-1.5">Log as</p>
                  <div className="grid grid-cols-4 gap-1.5">
                    {MEAL_TYPES.map((mt) => (
                      <button
                        key={mt.id}
                        type="button"
                        onClick={() => setMealType(mt.id)}
                        className={`py-2 rounded-xl text-xs font-bold border transition ${
                          mealType === mt.id
                            ? 'bg-emerald-600 text-white border-emerald-600'
                            : 'bg-slate-50 border-slate-200 text-slate-600 hover:border-slate-300'
                        }`}
                      >
                        {mt.label}
                      </button>
                    ))}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => saveMeal(selectedScaled)}
                  className="flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-6 py-2.5 rounded-xl transition shadow-sm"
                >
                  <Plus className="w-4 h-4" /> Log Meal
                </button>
              </div>
            </div>

            {/* Product-Specific Instruction Cards */}
            <ProductInstructionCards product={selectedScaled} profile={profile} />

            {/* Post-Meal Movement Card */}
            <ExerciseSuggestion product={selectedScaled} trackType={profile?.track_type ?? 'no_gym'} />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Search Results */}
      {tab === 'search' && results.length > 0 && !selected && (
        <div className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
            {query.trim() ? `Matches (${results.length})` : `${CATEGORIES.find((c) => c.id === category)?.label || 'Filtered'} Foods`}
          </p>
          <ul className="grid sm:grid-cols-2 gap-2.5">
            {results.map((r, idx) => (
              <li key={`${r.barcode}-${idx}`}>
                <button
                  type="button"
                  onClick={() => {
                    setSelected(r);
                    setServingInput('');
                  }}
                  className="w-full h-full flex items-center gap-3 bg-white border border-slate-200/80 hover:border-emerald-400 rounded-2xl px-4 py-3 shadow-card transition text-left"
                >
                  {sanitizeImageUrl(r.image) ? (
                    <img src={sanitizeImageUrl(r.image)!} alt="" className="w-11 h-11 rounded-xl object-cover border border-slate-100 shrink-0" />
                  ) : null}
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-slate-900 truncate">{r.name}</p>
                    <p className="text-xs text-slate-500 truncate">
                      {r.brand ?? r.source} · {r.perServing.calories} kcal / {r.servingLabel || `${r.servingG}g`}
                    </p>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      P {r.perServing.protein}g · C {r.perServing.carbs}g · F {r.perServing.fat}g
                    </p>
                  </div>
                  <span
                    className={`shrink-0 w-8 h-8 rounded-xl border flex items-center justify-center text-xs font-extrabold ${
                      GRADE_COLORS[r.safetyGrade]
                    }`}
                  >
                    {r.safetyGrade}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {tab === 'search' && results.length === 0 && !selected && !busy && !query.trim() && (
        <HealthyKeyPoints compact />
      )}
    </div>
  );
}
