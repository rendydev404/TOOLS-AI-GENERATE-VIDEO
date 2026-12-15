// MCP: menyambungkan Video Jualan ke ChatGPT, Claude, Gemini, dan aplikasi AI lain. Pengguna memilih aplikasinya (logo resmi),
// lalu muncul link MCP + langkah singkat. Di bawahnya daftar aplikasi yang sudah terhubung (bisa diputus).
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, MessageSquareText, PlugZap, TerminalSquare, Unplug } from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { Button, CopyButton, Notice } from '@/components/ui/Primitives';
import { ConfirmModal } from '@/components/ui/CustomControls';
import { ChatGPTLogo, ClaudeLogo, GeminiLogo } from '@/components/ui/AiLogos';
import { useApp } from '@/context/AppContext';
import { apiFetch, ApiError } from '@/lib/session';

interface Connection {
  clientId: string;
  name: string;
  connectedAt: string;
  lastUsedAt: string | null;
}

type Target = 'chatgpt' | 'claude' | 'gemini' | 'lainnya';
type CardApp = Exclude<Target, 'lainnya'>;

const fallbackUrl = () => `${window.location.origin}/mcp`;

const APPS: Record<Target, { name: string; open?: { label: string; href: string } }> = {
  chatgpt: { name: 'ChatGPT', open: { label: 'Buka ChatGPT', href: 'https://chatgpt.com/#settings/Connectors' } },
  claude: { name: 'Claude', open: { label: 'Buka Claude', href: 'https://claude.ai/settings/connectors' } },
  gemini: { name: 'Gemini', open: { label: 'Buka Gemini', href: 'https://gemini.google.com/app' } },
  lainnya: { name: 'aplikasi AI lain' },
};

function AppLogo({ app, size }: { app: Target | string; size: number }) {
  const key = app.toLowerCase();
  if (key.includes('chatgpt') || key.includes('openai')) return <ChatGPTLogo size={size} className="text-[#0f0f0f]" />;
  if (key.includes('claude')) return <ClaudeLogo size={size} />;
  if (key.includes('gemini') || key.includes('google')) return <GeminiLogo size={size} />;
  return <TerminalSquare size={size} strokeWidth={1.75} className="text-[#0f0f0f]" />;
}

function Steps({ items }: { items: React.ReactNode[] }) {
  return (
    <ol className="space-y-3">
      {items.map((item, i) => (
        <li key={i} className="flex gap-3">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--brand-soft)] text-[12px] font-semibold text-[var(--text-primary)]">
            {i + 1}
          </span>
          <div className="min-w-0 pt-0.5 text-[14px] leading-relaxed text-[var(--text-secondary)]">{item}</div>
        </li>
      ))}
    </ol>
  );
}

const B = ({ children }: { children: React.ReactNode }) => <b className="font-medium text-[var(--text-primary)]">{children}</b>;

function formatDate(iso: string | null): string {
  if (!iso) return 'belum pernah';
  return new Date(iso).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

const EXAMPLES = [
  'Cek saldo Video Jualan saya.',
  'Buatkan video jualan 9:16 durasi 8 detik: perempuan muda mencicipi keripik pedas "Kriuk Mantap" lalu bilang "Pedesnya nagih, sekali buka langsung habis!"',
  'Bikin 3 video iklan sabun cuci muka, tiap video beda hook pembuka.',
  'Tampilkan 5 video terakhir saya beserta link unduhnya.',
];

/** Kartu pilihan aplikasi: logo resmi di kotak putih, nama, dan tanda centang saat dipilih. */
function AppCard({ app, selected, onClick }: { app: CardApp; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`relative flex items-center gap-4 rounded-2xl border p-4 text-left transition-colors sm:flex-col sm:items-start sm:gap-5 sm:p-5 ${
        selected
          ? 'border-[var(--text-primary)] bg-[var(--state-hover)]'
          : 'border-[var(--border-default)] hover:border-[var(--border-strong)] hover:bg-[var(--state-hover)]'
      }`}
    >
      <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white">
        <AppLogo app={app} size={30} />
      </span>
      <span className="min-w-0">
        <span className="block font-display text-[17px] font-bold text-[var(--text-primary)]">{APPS[app].name}</span>
        <span className="mt-0.5 block text-[13px] text-[var(--text-secondary)]">
          {selected ? 'Link MCP ada di bawah' : 'Klik untuk dapat link MCP'}
        </span>
      </span>
      {selected && (
        <span className="absolute right-4 top-4 flex h-6 w-6 items-center justify-center rounded-full bg-[var(--text-primary)] text-[var(--bg-canvas)]">
          <Check size={14} strokeWidth={3} />
        </span>
      )}
    </button>
  );
}

export function McpPage() {
  const { copyText, pushToast } = useApp();
  const [mcpUrl, setMcpUrl] = useState(fallbackUrl);
  const [connections, setConnections] = useState<Connection[] | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [toRemove, setToRemove] = useState<Connection | null>(null);
  const panelRef = useRef<HTMLElement>(null);

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{ mcpUrl: string; connections: Connection[] }>('/mcp/connections');
      setMcpUrl(data.mcpUrl);
      setConnections(data.connections);
    } catch {
      setConnections([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const choose = (t: Target) => {
    setTarget(t);
    // Di HP panel link ada di bawah kartu (di luar layar): gulir sampai judul & link MCP-nya terlihat di atas.
    if (window.innerWidth < 640) requestAnimationFrame(() => panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const disconnect = async (c: Connection) => {
    try {
      await apiFetch(`/mcp/connections/${encodeURIComponent(c.clientId)}`, { method: 'DELETE' });
      pushToast(`${c.name} diputus`, 'success');
      void load();
    } catch (err) {
      pushToast(err instanceof ApiError ? err.message : 'Gagal memutus koneksi', 'danger');
    }
  };

  const code = (text: string) => (
    <code className="break-all rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[12.5px] text-[var(--text-primary)]">{text}</code>
  );

  const steps: Record<Target, React.ReactNode[]> = {
    chatgpt: [
      <>Salin link MCP di atas, lalu klik <B>Buka ChatGPT</B> (atau buka <B>Settings</B> → <B>Apps</B>).</>,
      <>Klik <B>Create</B> / <B>Tambah app</B>. Kalau belum muncul, nyalakan dulu <B>Developer mode</B> di bagian <B>Advanced</B>.</>,
      <>Isi nama <B>Video Jualan</B>, tempel link MCP, pilih autentikasi <B>OAuth</B>, lalu simpan.</>,
      <>Masuk dengan akun Video Jualan dan klik <B>Izinkan</B>. Selesai, di chat baru pilih <B>Video Jualan</B> lalu ketik perintah.</>,
    ],
    gemini: [
      <>Salin link MCP di atas, lalu klik <B>Buka Gemini</B> → <B>Settings</B> → <B>Connected Apps</B> / <B>Connectors</B>.</>,
      <>Klik <B>Add a custom app</B> / <B>+ Custom</B>, tempel link MCP, lalu klik <B>Next</B>.</>,
      <>Masuk dengan akun Video Jualan dan klik <B>Izinkan</B>. Selesai, Gemini langsung bisa membuat video.</>,
    ],
    claude: [
      <>Salin link MCP di atas, lalu klik <B>Buka Claude</B> (atau buka <B>Settings</B> → <B>Connectors</B>).</>,
      <>Klik <B>Add custom connector</B> (Tambah konektor kustom).</>,
      <>Isi nama <B>Video Jualan</B>, tempel link MCP, lalu klik <B>Add</B> → <B>Connect</B>.</>,
      <>Masuk dengan akun Video Jualan dan klik <B>Izinkan</B>. Selesai, Claude langsung bisa membuat video.</>,
    ],
    lainnya: [
      <>Di aplikasi AI yang mendukung <B>MCP</B> (Claude Code, Cursor, VS Code, dll.), tambahkan server MCP jarak jauh (<B>HTTP</B>) dengan link MCP di atas.</>,
      <>Claude Code cukup satu perintah: {code(`claude mcp add --transport http video-jualan ${mcpUrl}`)}</>,
      <>Gemini CLI: {code(`gemini mcp add --transport http video-jualan ${mcpUrl}`)} lalu ketik {code('/mcp auth video-jualan')}</>,
      <>Saat diminta login, masuk dengan akun Video Jualan dan klik <B>Izinkan</B>. Tidak perlu API key.</>,
    ],
  };

  const app = target ? APPS[target] : null;

  return (
    <AppShell>
      <div className="mx-auto flex max-w-[760px] flex-col gap-6">
        <div>
          <h1 className="font-display text-[25px] font-bold text-[var(--text-primary)]">MCP</h1>
          <p className="mt-1 text-[14px] font-medium text-[var(--text-secondary)]">
            Hubungkan Video Jualan ke ChatGPT, Claude, atau Gemini, lalu bikin video langsung dari chat.
          </p>
        </div>

        <section className="fx-card space-y-4 rounded-2xl p-5">
          <div className="flex items-center gap-2.5">
            <PlugZap size={18} className="text-[var(--text-secondary)]" />
            <h2 className="font-display text-[16px] font-bold text-[var(--text-primary)]">Mau dihubungkan ke mana?</h2>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {(['chatgpt', 'claude', 'gemini'] as const).map((a) => (
              <AppCard key={a} app={a} selected={target === a} onClick={() => choose(a)} />
            ))}
          </div>
          <button
            type="button"
            onClick={() => choose('lainnya')}
            className={`text-left text-[13px] font-medium underline-offset-4 hover:underline ${
              target === 'lainnya' ? 'text-[var(--text-primary)] underline' : 'text-[var(--text-secondary)]'
            }`}
          >
            Pakai aplikasi lain (Claude Code, Gemini CLI, Cursor, VS Code)?
          </button>
        </section>

        {target && app && (
          <section ref={panelRef} className="fx-card scroll-mt-20 space-y-5 rounded-2xl p-5">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white">
                <AppLogo app={target} size={22} />
              </span>
              <h2 className="font-display text-[16px] font-bold text-[var(--text-primary)]">Link MCP untuk {app.name}</h2>
            </div>
            <div className="space-y-2.5">
              <div className="min-w-0 truncate rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-3 font-mono text-[14px] text-[var(--text-primary)]">
                {mcpUrl}
              </div>
              <div className="flex flex-col gap-2.5 sm:flex-row">
                <CopyButton text={mcpUrl} onCopy={copyText} label="Salin link MCP" copiedLabel="Link tersalin!" size="md" />
                {app.open && (
                  <a
                    href={app.open.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-10 items-center justify-center gap-1.5 rounded-full border border-[var(--border-strong)] px-5 text-[14px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--state-hover)]"
                  >
                    {app.open.label}
                    <ArrowUpRight size={16} />
                  </a>
                )}
              </div>
              <p className="text-[12.5px] text-[var(--text-tertiary)]">
                Setiap video memakai 1 kredit dari saldo yang sama dengan aplikasi ini, dan dikembalikan otomatis bila gagal. Edit video gratis.
              </p>
            </div>
            <Steps items={steps[target]} />
            {target === 'chatgpt' && (
              <p className="text-[12.5px] text-[var(--text-tertiary)]">
                Menu aplikasi kustom tersedia di ChatGPT berbayar (Plus, Pro, Business). Nama menu bisa sedikit berbeda tergantung versi.
              </p>
            )}
            {target === 'claude' && (
              <p className="text-[12.5px] text-[var(--text-tertiary)]">Konektor kustom bisa dipakai di semua paket Claude (paket gratis dibatasi 1 konektor).</p>
            )}
            {target === 'gemini' && (
              <p className="text-[12.5px] text-[var(--text-tertiary)]">
                Fitur aplikasi kustom Gemini sedang diluncurkan bertahap, jadi menunya mungkin belum muncul di semua akun atau negara.
              </p>
            )}
          </section>
        )}

        <section className="fx-card space-y-4 rounded-2xl p-5">
          <div className="flex items-center gap-2.5">
            <MessageSquareText size={18} className="text-[var(--text-secondary)]" />
            <h2 className="font-display text-[16px] font-bold text-[var(--text-primary)]">Contoh perintah</h2>
          </div>
          <div className="grid gap-2.5">
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => void copyText(ex, 'Perintah disalin')}
                className="fx-btn rounded-xl px-4 py-3 text-left text-[14px] leading-relaxed text-[var(--text-primary)]"
              >
                {ex}
              </button>
            ))}
          </div>
          <Notice kind="info">
            Video selesai dalam 1–3 menit. AI akan memberi link tonton &amp; unduh (berlaku 72 jam). Mau pakai foto produk sebagai
            acuan? Tempel link gambarnya langsung (yang berakhiran .jpg / .png) di chat.
          </Notice>
        </section>

        <section className="fx-card space-y-4 rounded-2xl p-5">
          <div className="flex items-center gap-2.5">
            <Unplug size={18} className="text-[var(--text-secondary)]" />
            <h2 className="font-display text-[16px] font-bold text-[var(--text-primary)]">Aplikasi yang terhubung</h2>
          </div>
          {connections === null ? (
            <div className="h-14 animate-pulse rounded-xl bg-[var(--bg-subtle)]" />
          ) : connections.length === 0 ? (
            <p className="text-[14px] text-[var(--text-secondary)]">Belum ada. Setelah kamu klik Izinkan, aplikasinya muncul di sini.</p>
          ) : (
            <ul className="divide-y divide-[var(--border-soft)]">
              {connections.map((c) => (
                <li key={c.clientId} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white">
                    <AppLogo app={c.name} size={22} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-medium text-[var(--text-primary)]">{c.name}</div>
                    <div className="text-[12.5px] text-[var(--text-tertiary)]">
                      Terhubung {formatDate(c.connectedAt)} · terakhir dipakai {formatDate(c.lastUsedAt)}
                    </div>
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => setToRemove(c)}>
                    Putuskan
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <ConfirmModal
        open={toRemove !== null}
        onClose={() => setToRemove(null)}
        onConfirm={() => toRemove && void disconnect(toRemove)}
        title={`Putuskan ${toRemove?.name ?? 'aplikasi'}?`}
        description="Aplikasi ini tidak bisa lagi membuat video atas nama kamu. Kamu bisa menghubungkannya lagi kapan saja."
        confirmLabel="Ya, Putuskan"
      />
    </AppShell>
  );
}
