// Pixel iklan Meta (Facebook & Instagram): admin menambah ID pixel, lalu pixel dipasang otomatis di landing page,
// halaman masuk/daftar/kredit, dan aplikasi (tidak di /admin). Event standar dikirim tanpa perlu kode tambahan.
import { useEffect, useMemo, useState } from 'react';
import { Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Button, Switch, Tag } from '@/components/ui/Primitives';
import { ApiError } from '@/lib/session';
import { PageHeader } from './AdminApp';
import { Card, Empty, Field, Input, Skeleton } from './ui';
import { adminApi, extractPixelId, type MetaPixel } from './api';

const MAX_PIXELS = 10;

function pixelError(p: MetaPixel, all: MetaPixel[]): string | null {
  if (!p.id) return 'Isi ID pixel.';
  if (p.id.length < 5) return 'ID pixel terlalu pendek (biasanya 15–16 digit).';
  if (all.filter((o) => o.id === p.id).length > 1) return 'ID ini sudah ada di daftar.';
  return null;
}

const EVENTS: { name: string; when: string; data: string }[] = [
  { name: 'PageView', when: 'Setiap halaman dibuka (landing, daftar, kredit, aplikasi)', data: '—' },
  { name: 'CompleteRegistration', when: 'Daftar akun baru (email atau Google)', data: '—' },
  { name: 'InitiateCheckout', when: 'Memilih paket di halaman Kredit', data: 'Nilai paket (IDR), id paket' },
  { name: 'AddPaymentInfo', when: 'Memilih metode bayar (QRIS / VA)', data: 'Nilai paket (IDR), id paket' },
  { name: 'Purchase', when: 'Pembayaran lunas', data: 'Nilai pesanan (IDR), id paket, id pesanan' },
];

export function AdsPage() {
  const [saved, setSaved] = useState<MetaPixel[] | null>(null);
  const [pixels, setPixels] = useState<MetaPixel[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    adminApi
      .tracking()
      .then((d) => {
        setSaved(d.tracking.metaPixels);
        setPixels(d.tracking.metaPixels);
      })
      .catch((e) => setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'Data tidak bisa dimuat.' }));
  }, []);

  const dirty = saved != null && JSON.stringify(saved) !== JSON.stringify(pixels);
  const errors = useMemo(() => pixels.map((p) => pixelError(p, pixels)), [pixels]);
  const invalid = errors.some(Boolean);
  const activeCount = (saved ?? []).filter((p) => p.active).length;

  const setPixel = (i: number, patch: Partial<MetaPixel>) => setPixels((list) => list.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const add = () => setPixels((list) => [...list, { id: '', name: '', active: true }]);

  const save = async () => {
    if (invalid) return;
    setBusy(true);
    setMsg(null);
    try {
      const d = await adminApi.saveTracking({ metaPixels: pixels });
      setSaved(d.tracking.metaPixels);
      setPixels(d.tracking.metaPixels);
      setMsg({ ok: true, text: 'Tersimpan. Pixel aktif untuk pengunjung yang membuka halaman setelah ini.' });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof ApiError ? e.message : 'Gagal menyimpan.' });
    } finally {
      setBusy(false);
    }
  };
  const reset = () => {
    if (!saved) return;
    setPixels(saved);
    setMsg(null);
  };

  return (
    <>
      <PageHeader
        title="Pixel iklan"
        sub="Meta Pixel untuk iklan Facebook & Instagram"
        actions={
          <div className="hidden gap-2 sm:flex">
            <Button variant="ghost" icon={<RotateCcw size={15} />} onClick={reset} disabled={!dirty || busy}>
              Batal
            </Button>
            <Button variant="primary" loading={busy} disabled={!dirty || invalid} onClick={save}>
              Simpan
            </Button>
          </div>
        }
      />
      <div className="space-y-5 px-5 pt-3 md:px-8">
        {msg && <p className={`rounded-xl px-3 py-2 text-[13px] ${msg.ok ? 'bg-[var(--success-soft)] text-[var(--success-fg)]' : 'bg-[var(--danger-soft)] text-[var(--danger-fg)]'}`}>{msg.text}</p>}

        {saved == null ? (
          <Skeleton className="h-[260px]" />
        ) : (
          <Card
            title="Meta Pixel"
            action={<Tag tone={activeCount ? 'success' : 'neutral'}>{activeCount ? `${activeCount} aktif di website` : 'Belum aktif'}</Tag>}
          >
            {pixels.length === 0 ? (
              <div className="flex flex-col items-center pb-2">
                <Empty title="Belum ada pixel" sub="Tambahkan ID pixel dari Meta Events Manager supaya iklan bisa mengukur pendaftaran & pembelian." />
                <Button variant="primary" icon={<Plus size={16} />} onClick={add}>
                  Tambah pixel
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                {pixels.map((p, i) => (
                  <div key={i} className="grid gap-3 rounded-2xl border border-[var(--border-soft)] bg-[var(--bg-subtle)]/40 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_148px] sm:items-start sm:p-4">
                    <Field label="Nama (bebas)">
                      <Input value={p.name} maxLength={40} placeholder="mis. Iklan FB utama" onChange={(e) => setPixel(i, { name: e.target.value })} />
                    </Field>
                    <Field label="ID pixel" hint={errors[i] ? <span className="text-[var(--danger-fg)]">{errors[i]}</span> : 'Boleh tempel kode pixel lengkap, ID-nya diambil otomatis.'}>
                      <Input
                        value={p.id}
                        inputMode="numeric"
                        placeholder="1234567890123456"
                        aria-invalid={Boolean(errors[i])}
                        onChange={(e) => setPixel(i, { id: extractPixelId(e.target.value) })}
                      />
                    </Field>
                    <div className="flex items-center justify-between gap-3 sm:h-[62px] sm:items-end sm:pb-1.5">
                      <label className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
                        <Switch checked={p.active} onChange={(v) => setPixel(i, { active: v })} label={`Aktifkan ${p.name || 'pixel'}`} />
                        {p.active ? 'Aktif' : 'Nonaktif'}
                      </label>
                      <button
                        type="button"
                        onClick={() => setPixels((list) => list.filter((_, j) => j !== i))}
                        aria-label={`Hapus ${p.name || 'pixel'}`}
                        className="grid size-9 place-items-center rounded-full text-[var(--text-tertiary)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger-fg)]"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                ))}
                {pixels.length < MAX_PIXELS && (
                  <button
                    type="button"
                    onClick={add}
                    className="flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--border-strong)] text-[13.5px] text-[var(--text-secondary)] hover:bg-[var(--state-hover)]"
                  >
                    <Plus size={17} /> Tambah pixel
                  </button>
                )}
              </div>
            )}
          </Card>
        )}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <Card title="Event yang dikirim otomatis" pad={false}>
            {/* HP: daftar bertumpuk supaya halaman tidak melebar */}
            <ul className="border-t border-[var(--border-soft)] sm:hidden">
              {EVENTS.map((e) => (
                <li key={e.name} className="border-b border-[var(--border-soft)] px-5 py-3 last:border-0">
                  <div className="font-mono text-[12.5px] text-[var(--text-primary)]">{e.name}</div>
                  <div className="mt-0.5 text-[13px] text-[var(--text-secondary)]">{e.when}</div>
                  {e.data !== '—' && <div className="mt-0.5 text-[12px] text-[var(--text-tertiary)]">{e.data}</div>}
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[520px] text-left text-[13px]">
                <thead>
                  <tr className="border-y border-[var(--border-soft)] text-[12px] text-[var(--text-tertiary)]">
                    <th className="px-5 py-2 font-normal">Event</th>
                    <th className="px-3 py-2 font-normal">Kapan</th>
                    <th className="px-5 py-2 font-normal">Data</th>
                  </tr>
                </thead>
                <tbody>
                  {EVENTS.map((e) => (
                    <tr key={e.name} className="border-b border-[var(--border-soft)] last:border-0">
                      <td className="px-5 py-2.5 font-mono text-[12.5px] text-[var(--text-primary)]">{e.name}</td>
                      <td className="px-3 py-2.5 text-[var(--text-secondary)]">{e.when}</td>
                      <td className="px-5 py-2.5 text-[var(--text-tertiary)]">{e.data}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <Card title="Cara cek pixel jalan">
            <ol className="list-decimal space-y-2 pl-4 text-[13px] leading-relaxed text-[var(--text-secondary)]">
              <li>
                Buka <span className="text-[var(--text-primary)]">Meta Events Manager</span>, pilih pixel, lalu tab <span className="text-[var(--text-primary)]">Uji event</span>.
              </li>
              <li>Masukkan alamat website ini, buka, lalu coba daftar atau pilih paket. Event muncul dalam beberapa detik.</li>
              <li>
                Atau pasang ekstensi Chrome <span className="text-[var(--text-primary)]">Meta Pixel Helper</span> untuk melihat event di setiap halaman.
              </li>
            </ol>
            <p className="mt-3 text-[12px] text-[var(--text-tertiary)]">Halaman admin tidak dilacak. Pembelian dikirim sekali per pesanan, jadi tidak tercatat dobel.</p>
          </Card>
        </div>
      </div>

      {dirty && (
        <div className="fixed inset-x-3 bottom-24 z-30 flex items-center justify-between gap-3 rounded-2xl bg-[var(--bg-inverse)] px-4 py-3 text-[13.5px] text-[var(--panel)] shadow-lg sm:hidden">
          <span>{invalid ? 'Periksa ID pixel' : 'Ada perubahan'}</span>
          <span className="flex gap-2">
            <button type="button" onClick={reset} className="px-2 opacity-75">
              Batal
            </button>
            <button type="button" onClick={save} disabled={busy || invalid} className="rounded-full bg-[var(--panel)] px-4 py-1.5 font-medium text-[var(--text-primary)] disabled:opacity-50">
              {busy ? 'Menyimpan…' : 'Simpan'}
            </button>
          </span>
        </div>
      )}
    </>
  );
}
