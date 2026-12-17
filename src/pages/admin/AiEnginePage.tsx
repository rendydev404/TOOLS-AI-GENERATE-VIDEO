import { useEffect, useState } from 'react';
import { AlertCircle, Check, CheckCircle2, ChevronDown, Cpu, RefreshCw, Save, Sliders, Video, Volume2, VolumeX } from 'lucide-react';
import { Button } from '@/components/ui/Primitives';
import { PageHeader } from './AdminApp';
import { Card, Field, Input } from './ui';
import { adminApi, type AiEngineSettings, type AiEngineStatusResponse } from './api';

const MODE_OPTIONS: Array<{ value: AiEngineSettings['mode']; title: string; desc: string }> = [
  {
    value: 'nexabot',
    title: 'Nexabot Saja',
    desc: 'Semua video jualan dikirim ke Nexabot Omni (dengan cadangan SnapGen bila aktif).',
  },
  {
    value: 'josji',
    title: 'Josji Saja',
    desc: 'Semua video jualan berfoto acuan & Motion Control memakai mesin Josji (Weavy Kling).',
  },
  {
    value: 'hybrid',
    title: 'Hybrid / Fallback',
    desc: 'Mesin utama mengerjakan dulu; bila gagal atau antre penuh otomatis dialihkan ke mesin cadangan.',
  },
];

const KLING_MODELS: Array<{ value: AiEngineSettings['josjiModel']; label: string; cost: string }> = [
  { value: 'weavy_kling_26_std', label: 'Kling 2.6 Standard', cost: '50 Kredit Weavy' },
  { value: 'weavy_kling_26_pro', label: 'Kling 2.6 Pro', cost: '109 Kredit Weavy' },
  { value: 'weavy_kling_30_std', label: 'Kling 3.0 Standard', cost: '123 Kredit Weavy' },
  { value: 'weavy_kling_30_pro', label: 'Kling 3.0 Pro', cost: '164 Kredit Weavy' },
];

export function AiEnginePage() {
  const [data, setData] = useState<AiEngineStatusResponse | null>(null);
  const [form, setForm] = useState<AiEngineSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const load = async () => {
    setLoading(true);
    setMsg(null);
    try {
      const res = await adminApi.aiEngine();
      setData(res);
      setForm(res.settings);
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Gagal memuat pengaturan mesin AI.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const save = async () => {
    if (!form) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await adminApi.saveAiEngine(form);
      setForm(res.settings);
      setMsg({ kind: 'ok', text: 'Pengaturan mesin AI berhasil disimpan.' });
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Gagal menyimpan pengaturan.' });
    } finally {
      setSaving(false);
    }
  };

  const selectedModel = KLING_MODELS.find((m) => m.value === form?.josjiModel) ?? KLING_MODELS[0];

  return (
    <>
      <PageHeader
        title="Mesin AI Video"
        sub="Atur penyedia video antara Nexabot, Josji (Weavy Kling), atau mode Hybrid."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => void load()} disabled={loading}>
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              Muat ulang
            </Button>
            <Button variant="primary" onClick={() => void save()} disabled={saving || !form}>
              <Save size={15} />
              {saving ? 'Menyimpan...' : 'Simpan'}
            </Button>
          </div>
        }
      />

      <div className="space-y-5 px-5 pt-4 md:px-8">
        {msg && (
          <div
            className={`flex items-center gap-2.5 rounded-2xl border px-4 py-3 text-[13.5px] ${
              msg.kind === 'ok'
                ? 'border-[var(--success-border)] bg-[var(--success-bg)] text-[var(--success-fg)]'
                : 'border-[var(--danger-border)] bg-[var(--danger-bg)] text-[var(--danger-fg)]'
            }`}
          >
            {msg.kind === 'ok' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
            <span>{msg.text}</span>
          </div>
        )}

        {data && (
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] text-[var(--text-secondary)]">Nexabot Omni</span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    data.providers.nexabotConfigured
                      ? 'bg-[var(--success-bg)] text-[var(--success-fg)]'
                      : 'bg-[var(--bg-muted)] text-[var(--text-tertiary)]'
                  }`}
                >
                  {data.providers.nexabotConfigured ? 'Terkonfigurasi' : 'Belum diatur'}
                </span>
              </div>
              <div className="mt-2 text-[13px] text-[var(--text-primary)]">Text-to-Video & Image-to-Video</div>
            </div>

            <div className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] text-[var(--text-secondary)]">SnapGen Cadangan</span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    data.providers.snapgenConfigured
                      ? 'bg-[var(--success-bg)] text-[var(--success-fg)]'
                      : 'bg-[var(--bg-muted)] text-[var(--text-tertiary)]'
                  }`}
                >
                  {data.providers.snapgenConfigured ? 'Terkonfigurasi' : 'Tidak aktif'}
                </span>
              </div>
              <div className="mt-2 text-[13px] text-[var(--text-primary)]">Backup Omni & Foto Produk</div>
            </div>

            <div className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] text-[var(--text-secondary)]">Josji (Weavy Kling)</span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    data.providers.josji.online
                      ? 'bg-[var(--success-bg)] text-[var(--success-fg)]'
                      : data.providers.josji.configured
                        ? 'bg-[var(--danger-bg)] text-[var(--danger-fg)]'
                        : 'bg-[var(--bg-muted)] text-[var(--text-tertiary)]'
                  }`}
                >
                  {data.providers.josji.online ? 'Online' : data.providers.josji.configured ? 'Offline' : 'JOSJI_BASE_URL kosong'}
                </span>
              </div>
              <div className="mt-2 text-[13px] text-[var(--text-primary)]">
                {data.providers.josji.online
                  ? `${data.providers.josji.activeAccounts ?? 0}/${data.providers.josji.accountsCount ?? 0} akun aktif · ${data.providers.josji.totalCredits ?? 0} kredit`
                  : 'Motion Control & Kling 2.6 / 3.0'}
              </div>
            </div>
          </div>
        )}

        {form && (
          <div className="grid gap-5 lg:grid-cols-2">
            <Card title="Mode Pemilihan Mesin">
              <div className="space-y-2.5">
                {MODE_OPTIONS.map((opt) => {
                  const active = form.mode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setForm({ ...form, mode: opt.value })}
                      className={`w-full rounded-xl border p-3.5 text-left transition-colors ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--bg-muted)]'
                          : 'border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--state-hover)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 text-[14px] font-medium text-[var(--text-primary)]">
                          <Cpu size={15} />
                          {opt.title}
                        </span>
                        {active && <Check size={16} className="text-[var(--accent-fg)]" />}
                      </div>
                      <p className="mt-1 text-[12.5px] text-[var(--text-secondary)]">{opt.desc}</p>
                    </button>
                  );
                })}
              </div>

              {form.mode === 'hybrid' && (
                <div className="mt-4 border-t border-[var(--border-default)] pt-4">
                  <div className="mb-2 text-[12.5px] font-medium text-[var(--text-secondary)]">Mesin Utama (saat Hybrid)</div>
                  <div className="grid grid-cols-2 gap-2">
                    {(['nexabot', 'josji'] as const).map((p) => (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setForm({ ...form, primary: p })}
                        className={`rounded-xl border px-3 py-2 text-[13px] font-medium transition-colors ${
                          form.primary === p
                            ? 'border-[var(--accent)] bg-[var(--bg-muted)] text-[var(--text-primary)]'
                            : 'border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--state-hover)]'
                        }`}
                      >
                        {p === 'nexabot' ? 'Nexabot Utama' : 'Josji Utama'}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </Card>

            <Card title="Konfigurasi Josji (Weavy Kling)">
              <div className="space-y-4">
                <div className="relative">
                  <div className="mb-1.5 text-[12.5px] text-[var(--text-secondary)]">Model Kling Aktif</div>
                  <button
                    type="button"
                    onClick={() => setModelOpen((o) => !o)}
                    className="flex h-10 w-full items-center justify-between rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-[13.5px] text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
                  >
                    <span className="flex items-center gap-2">
                      <Sliders size={14} className="text-[var(--text-secondary)]" />
                      <span>{selectedModel.label}</span>
                      <span className="text-[12px] text-[var(--text-tertiary)]">({selectedModel.cost})</span>
                    </span>
                    <ChevronDown size={16} className="text-[var(--text-secondary)]" />
                  </button>
                  {modelOpen && (
                    <div className="absolute z-20 mt-1.5 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)] p-1.5 shadow-lg">
                      {KLING_MODELS.map((m) => (
                        <button
                          key={m.value}
                          type="button"
                          onClick={() => {
                            setForm({ ...form, josjiModel: m.value });
                            setModelOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-[13px] ${
                            form.josjiModel === m.value
                              ? 'bg-[var(--bg-muted)] font-medium text-[var(--text-primary)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--state-hover)]'
                          }`}
                        >
                          <span>{m.label}</span>
                          <span className="text-[11.5px] text-[var(--text-tertiary)]">{m.cost}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <Field
                  label="URL Video Referensi Gerakan Default (MP4 Publik)"
                  hint="Dipakai saat user membuat video jualan biasa (tanpa upload video referensi) dengan mesin Josji."
                >
                  <Input
                    type="url"
                    placeholder="https://cdn.domain.com/motion-template.mp4"
                    value={form.defaultMotionVideoUrl}
                    onChange={(e) => setForm({ ...form, defaultMotionVideoUrl: e.target.value })}
                  />
                </Field>

                <div>
                  <div className="mb-1.5 text-[12.5px] text-[var(--text-secondary)]">Orientasi Karakter Default</div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, characterOrientation: 'video' })}
                      className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-[13px] ${
                        form.characterOrientation === 'video'
                          ? 'border-[var(--accent)] bg-[var(--bg-muted)] font-medium text-[var(--text-primary)]'
                          : 'border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--state-hover)]'
                      }`}
                    >
                      <Video size={14} />
                      Ikuti Video
                    </button>
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, characterOrientation: 'image' })}
                      className={`flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-[13px] ${
                        form.characterOrientation === 'image'
                          ? 'border-[var(--accent)] bg-[var(--bg-muted)] font-medium text-[var(--text-primary)]'
                          : 'border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--state-hover)]'
                      }`}
                    >
                      <Video size={14} />
                      Ikuti Foto
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setForm({ ...form, keepOriginalSound: !form.keepOriginalSound })}
                  className="flex w-full items-center justify-between rounded-xl border border-[var(--border-default)] px-3.5 py-2.5 text-[13px] text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
                >
                  <span className="flex items-center gap-2">
                    {form.keepOriginalSound ? <Volume2 size={15} /> : <VolumeX size={15} />}
                    Pertahankan suara asli video referensi
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
                      form.keepOriginalSound
                        ? 'bg-[var(--success-bg)] text-[var(--success-fg)]'
                        : 'bg-[var(--bg-muted)] text-[var(--text-tertiary)]'
                    }`}
                  >
                    {form.keepOriginalSound ? 'Aktif' : 'Mati'}
                  </span>
                </button>
              </div>
            </Card>
          </div>
        )}
      </div>
    </>
  );
}
