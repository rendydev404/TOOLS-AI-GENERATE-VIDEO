import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Cpu,
  KeyRound,
  Plus,
  RefreshCw,
  Save,
  Sliders,
  Trash2,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Button } from '@/components/ui/Primitives';
import { PageHeader } from './AdminApp';
import { Card, Field, Input, Modal } from './ui';
import { adminApi, type AiEngineSettings, type AiEngineStatusResponse, type JosjiAccount } from './api';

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

const ALLOWED_MODEL_SCOPES = [
  { value: 'ALL', label: 'Semua Model Kling (2.6 & 3.0)' },
  { value: 'weavy_kling_26_std', label: 'Khusus Kling 2.6 Standard' },
  { value: 'weavy_kling_26_pro', label: 'Khusus Kling 2.6 Pro' },
  { value: 'weavy_kling_30_std', label: 'Khusus Kling 3.0 Standard' },
  { value: 'weavy_kling_30_pro', label: 'Khusus Kling 3.0 Pro' },
];

export function AiEnginePage() {
  const [data, setData] = useState<AiEngineStatusResponse | null>(null);
  const [form, setForm] = useState<AiEngineSettings | null>(null);
  const [accounts, setAccounts] = useState<JosjiAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // State kelola akun Weavy (Josji)
  const [bulkTokens, setBulkTokens] = useState('');
  const [allowedScope, setAllowedScope] = useState('ALL');
  const [addingTokens, setAddingTokens] = useState(false);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [cleaning, setCleaning] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<JosjiAccount | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = async () => {
    setLoading(true);
    setMsg(null);
    try {
      const res = await adminApi.aiEngine();
      setData(res);
      setForm(res.settings);
      if (res.providers.josji.online) {
        try {
          const accRes = await adminApi.josjiAccounts();
          setAccounts(accRes.accounts || []);
        } catch {
          setAccounts([]);
        }
      } else {
        setAccounts([]);
      }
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

  const handleBulkAdd = async () => {
    if (!bulkTokens.trim()) {
      setMsg({ kind: 'err', text: 'Tempel minimal 1 refresh token Weavy terlebih dahulu.' });
      return;
    }
    setAddingTokens(true);
    setMsg(null);
    try {
      const res = await adminApi.josjiBulkAdd(bulkTokens.trim(), allowedScope);
      setAccounts(res.accounts || []);
      setBulkTokens('');
      const parts = [
        res.added_count ? `${res.added_count} baru` : null,
        res.updated_count ? `${res.updated_count} diperbarui` : null,
        `${res.ready_count} siap`,
        res.failed_count ? `${res.failed_count} gagal` : null,
      ].filter(Boolean);
      setMsg({ kind: 'ok', text: `Token Weavy diproses (${parts.join(', ')}).` });
      void load();
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Gagal menambahkan token Weavy.' });
    } finally {
      setAddingTokens(false);
    }
  };

  const handleCheck = async (accountId?: string) => {
    setCheckingId(accountId ?? '__all__');
    setMsg(null);
    try {
      const res = await adminApi.josjiCheckAccounts(accountId);
      setAccounts(res.accounts || []);
      setMsg({ kind: 'ok', text: accountId ? 'Saldo live akun diperbarui.' : 'Saldo live semua akun Weavy diperbarui.' });
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Gagal mengecek saldo akun Weavy.' });
    } finally {
      setCheckingId(null);
    }
  };

  const handleCleanup = async () => {
    setCleaning(true);
    setMsg(null);
    try {
      const res = await adminApi.josjiCleanupAccounts();
      setAccounts(res.accounts || []);
      setMsg({ kind: 'ok', text: `${res.removed} akun expired/saldo 0 dihapus.` });
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Gagal membersihkan akun.' });
    } finally {
      setCleaning(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setMsg(null);
    try {
      const res = await adminApi.josjiDeleteAccount(deleteTarget.id);
      setAccounts(res.accounts || []);
      setDeleteTarget(null);
      setMsg({ kind: 'ok', text: 'Akun Weavy berhasil dihapus dari pool VPS 3.' });
    } catch (e) {
      setMsg({ kind: 'err', text: e instanceof Error ? e.message : 'Gagal menghapus akun.' });
    } finally {
      setDeleting(false);
    }
  };

  const selectedModel = KLING_MODELS.find((m) => m.value === form?.josjiModel) ?? KLING_MODELS[0];
  const selectedScope = ALLOWED_MODEL_SCOPES.find((s) => s.value === allowedScope) ?? ALLOWED_MODEL_SCOPES[0];
  const readyAccounts = accounts.filter((a) => a.enabled && a.available_credits >= 50).length;
  const totalCredits = Math.round(accounts.reduce((sum, a) => sum + (a.enabled ? a.available_credits || 0 : 0), 0));

  return (
    <>
      <PageHeader
        title="Mesin AI Video"
        sub="Atur penyedia video antara Nexabot, Josji (Weavy Kling), atau mode Hybrid, serta kelola pool akun Weavy VPS 3."
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" icon={<RefreshCw size={15} className={loading ? 'animate-spin' : ''} />} onClick={() => void load()} disabled={loading}>
              Muat ulang
            </Button>
            <Button variant="primary" icon={<Save size={15} />} loading={saving} onClick={() => void save()} disabled={saving || !form}>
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
                  ? `${readyAccounts}/${accounts.length} akun siap (>=50) · ${totalCredits} kredit`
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

                <button
                  type="button"
                  onClick={() => setForm({ ...form, motionSnapgenBackup: !form.motionSnapgenBackup })}
                  className="flex w-full items-center justify-between gap-3 rounded-xl border border-[var(--border-default)] px-3.5 py-2.5 text-left text-[13px] text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
                >
                  <span>
                    <span className="block">Cadangan SnapGen untuk Motion Control Omni</span>
                    <span className="block text-[11.5px] text-[var(--text-tertiary)]">
                      Dipakai bila Nexabot gagal atau macet. ±54 kredit SnapGen (±Rp4.500) per video, Nexabot ±Rp300.
                    </span>
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
                      form.motionSnapgenBackup
                        ? 'bg-[var(--success-bg)] text-[var(--success-fg)]'
                        : 'bg-[var(--bg-muted)] text-[var(--text-tertiary)]'
                    }`}
                  >
                    {form.motionSnapgenBackup ? 'Aktif' : 'Mati'}
                  </span>
                </button>
              </div>
            </Card>
          </div>
        )}

        {data?.providers.josji.online && (
          <Card
            title="Pool Akun Weavy (Josji VPS 3)"
            action={
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<RefreshCw size={14} className={checkingId === '__all__' ? 'animate-spin' : ''} />}
                  onClick={() => void handleCheck()}
                  disabled={checkingId !== null}
                >
                  Refresh Semua Saldo
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon={<Trash2 size={14} />}
                  loading={cleaning}
                  onClick={() => void handleCleanup()}
                  disabled={cleaning}
                >
                  Bersihkan Expired/0
                </Button>
              </div>
            }
          >
            <div className="space-y-4">
              <div className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-muted)] p-4 space-y-3">
                <div className="flex items-center gap-2 text-[13.5px] font-medium text-[var(--text-primary)]">
                  <KeyRound size={15} />
                  <span>Tambah Refresh Token Weavy (otomatis cegah duplikat)</span>
                </div>
                <textarea
                  rows={3}
                  placeholder="Tempel 1 token per baris (atau format Label|Token)..."
                  value={bulkTokens}
                  onChange={(e) => setBulkTokens(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-3 font-mono text-[12.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative min-w-[240px]">
                    <button
                      type="button"
                      onClick={() => setScopeOpen((o) => !o)}
                      className="flex h-9 w-full items-center justify-between rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-[12.5px] text-[var(--text-primary)] hover:bg-[var(--state-hover)]"
                    >
                      <span>{selectedScope.label}</span>
                      <ChevronDown size={15} className="text-[var(--text-secondary)]" />
                    </button>
                    {scopeOpen && (
                      <div className="absolute z-20 mt-1.5 w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)] p-1 shadow-lg">
                        {ALLOWED_MODEL_SCOPES.map((s) => (
                          <button
                            key={s.value}
                            type="button"
                            onClick={() => {
                              setAllowedScope(s.value);
                              setScopeOpen(false);
                            }}
                            className={`block w-full rounded-lg px-3 py-1.5 text-left text-[12.5px] ${
                              allowedScope === s.value
                                ? 'bg-[var(--bg-muted)] font-medium text-[var(--text-primary)]'
                                : 'text-[var(--text-secondary)] hover:bg-[var(--state-hover)]'
                            }`}
                          >
                            {s.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <Button
                    size="sm"
                    variant="primary"
                    icon={!addingTokens ? <Plus size={14} /> : undefined}
                    loading={addingTokens}
                    onClick={() => void handleBulkAdd()}
                    disabled={addingTokens}
                  >
                    {addingTokens ? 'Memeriksa & Menyimpan...' : 'Tambah & Cek Token'}
                  </Button>
                </div>
              </div>

              {accounts.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border-default)] p-6 text-center text-[13px] text-[var(--text-secondary)]">
                  Belum ada akun Weavy di VPS 3. Tempel refresh token Weavy di atas untuk mulai menggunakan mesin Josji.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-[var(--border-default)]">
                  <table className="w-full text-left text-[13px]">
                    <thead className="border-b border-[var(--border-default)] bg-[var(--bg-muted)] text-[12px] text-[var(--text-secondary)]">
                      <tr>
                        <th className="px-3.5 py-2.5 font-medium">Akun / Label</th>
                        <th className="px-3.5 py-2.5 font-medium">Token</th>
                        <th className="px-3.5 py-2.5 font-medium">Saldo</th>
                        <th className="px-3.5 py-2.5 font-medium">Status</th>
                        <th className="px-3.5 py-2.5 text-right font-medium">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)]">
                      {accounts.map((acc) => {
                        const ready = acc.enabled && acc.available_credits >= 50 && acc.status !== 'EXPIRED';
                        return (
                          <tr key={acc.id} className="hover:bg-[var(--state-hover)]">
                            <td className="px-3.5 py-2.5">
                              <div className="font-medium text-[var(--text-primary)]">{acc.label}</div>
                              <div className="text-[11.5px] text-[var(--text-tertiary)]">
                                {acc.id} · {acc.allowed_models}
                              </div>
                            </td>
                            <td className="px-3.5 py-2.5 font-mono text-[12px] text-[var(--text-secondary)]">{acc.token_masked}</td>
                            <td className="num px-3.5 py-2.5 font-medium text-[var(--text-primary)]">{acc.available_credits}</td>
                            <td className="px-3.5 py-2.5">
                              <span
                                className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                  ready
                                    ? 'bg-[var(--success-bg)] text-[var(--success-fg)]'
                                    : 'bg-[var(--danger-bg)] text-[var(--danger-fg)]'
                                }`}
                              >
                                {acc.status}
                              </span>
                            </td>
                            <td className="px-3.5 py-2.5">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleCheck(acc.id)}
                                  disabled={checkingId !== null}
                                  title="Cek saldo live"
                                  className="grid size-8 place-items-center rounded-lg border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--state-hover)] hover:text-[var(--text-primary)]"
                                >
                                  <RefreshCw size={14} className={checkingId === acc.id ? 'animate-spin' : ''} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(acc)}
                                  title="Hapus akun"
                                  className="grid size-8 place-items-center rounded-lg border border-[var(--border-default)] text-[var(--danger-fg)] hover:bg-[var(--danger-bg)]"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </Card>
        )}
      </div>

      <Modal
        open={deleteTarget !== null}
        title="Hapus Akun Weavy?"
        onClose={() => !deleting && setDeleteTarget(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteTarget(null)} disabled={deleting}>
              Batal
            </Button>
            <Button variant="danger" loading={deleting} onClick={() => void handleConfirmDelete()} disabled={deleting}>
              Hapus Akun
            </Button>
          </>
        }
      >
        <p className="text-[13.5px] text-[var(--text-secondary)]">
          Akun <span className="font-medium text-[var(--text-primary)]">{deleteTarget?.label}</span> ({deleteTarget?.token_masked}) akan dihapus dari pool Josji di VPS 3.
        </p>
      </Modal>
    </>
  );
}
