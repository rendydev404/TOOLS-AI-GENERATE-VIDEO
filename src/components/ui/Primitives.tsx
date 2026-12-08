import React, { useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Info,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import type { ToastMessage } from '@/context/AppContext';
import { StudioFlowLogo } from './StudioFlowLogos';

/* Komponen dasar bergaya Google Flow: pil, garis 1px transparan, keadaan aktif abu terang,
   tombol utama putih. Semua warna lewat token di src/index.css. */

export function RangkaiLogo({ size = 30 }: { size?: number }) {
  return <StudioFlowLogo size={size} />;
}

export function Kbd({ children, onBrand = false }: { children: React.ReactNode; onBrand?: boolean }) {
  return (
    <kbd
      className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium leading-none ${
        onBrand ? 'bg-black/10 text-[#111111]' : 'bg-[var(--state-hover)] text-[var(--text-secondary)]'
      }`}
    >
      {children}
    </kbd>
  );
}

type ButtonVariant = 'primary' | 'accent' | 'tonal' | 'secondary' | 'ghost' | 'danger';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  icon?: React.ReactNode;
  iconRight?: React.ReactNode;
  hint?: string;
  loading?: boolean;
  fullWidth?: boolean;
}

const BUTTON_SIZES = {
  sm: 'h-8 px-3.5 text-[13px] gap-1.5',
  md: 'h-10 px-4.5 text-[14px] gap-2',
  lg: 'h-12 px-6 text-[15px] gap-2.5',
};

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-[var(--brand-primary)] text-[var(--text-on-brand)] hover:bg-[var(--brand-hover)]',
  accent: 'bg-[var(--accent)] text-white hover:brightness-110',
  tonal: 'bg-[var(--brand-soft)] text-[var(--text-primary)] hover:bg-[var(--state-active)]',
  secondary:
    'border border-[var(--border-strong)] bg-transparent text-[var(--text-primary)] hover:bg-[var(--state-hover)]',
  ghost: 'bg-transparent text-[var(--text-secondary)] hover:bg-[var(--state-hover)] hover:text-[var(--text-primary)]',
  danger: 'bg-[var(--danger-soft)] text-[var(--danger-fg)] hover:brightness-125',
};

export function Button({
  variant = 'primary',
  size = 'md',
  icon,
  iconRight,
  hint,
  loading = false,
  fullWidth = false,
  className = '',
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || loading}
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-medium transition-[background-color,color,filter] duration-150 focus-visible:outline-none focus-visible:shadow-[var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-40 ${
        BUTTON_SIZES[size]
      } ${BUTTON_VARIANTS[variant]} ${fullWidth ? 'w-full' : ''} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 size={16} className="animate-spin shrink-0" /> : icon}
      {children && <span className="truncate">{children}</span>}
      {!loading && iconRight}
      {hint && <Kbd onBrand={variant === 'primary'}>{hint}</Kbd>}
    </button>
  );
}

export function CopyButton({
  text,
  onCopy,
  label = 'Salin Prompt',
  copiedLabel = 'Tersalin!',
  variant = 'primary',
  size = 'sm',
  className = '',
}: {
  text: string;
  onCopy: (text: string, toastMsg?: string) => Promise<boolean>;
  label?: string;
  copiedLabel?: string;
  variant?: ButtonVariant;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const ok = await onCopy(text, 'Teks berhasil disalin ke clipboard');
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    }
  };

  return (
    <Button
      variant={copied ? 'tonal' : variant}
      size={size}
      onClick={handleClick}
      className={`${copied ? '!bg-[var(--success-soft)] !text-[var(--success-fg)]' : ''} ${className}`}
      icon={copied ? <Check size={15} strokeWidth={2} /> : <Copy size={14} strokeWidth={2} />}
    >
      {copied ? copiedLabel : label}
    </Button>
  );
}

export function Chip({
  label,
  selected = false,
  onClick,
  icon,
}: {
  label: string;
  selected?: boolean;
  onClick?: () => void;
  icon?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-colors ${
        selected
          ? 'border border-transparent bg-[var(--state-active)] text-[var(--text-primary)]'
          : 'border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--state-hover)] hover:text-[var(--text-primary)]'
      }`}
    >
      {selected ? <Check size={14} strokeWidth={2} /> : icon}
      <span>{label}</span>
    </button>
  );
}

export interface SegmentItem<T extends string | number> {
  value: T;
  label: string;
  sub?: string;
  count?: number;
}

export function SegmentedControl<T extends string | number>({
  items,
  value,
  onChange,
  fullWidth = false,
  tall = false,
}: {
  items: SegmentItem<T>[];
  value: T;
  onChange: (val: T) => void;
  fullWidth?: boolean;
  tall?: boolean;
}) {
  return (
    <div
      role="tablist"
      className={`inline-flex max-w-full gap-1 overflow-x-auto bg-[var(--bg-subtle)] p-1 ${
        tall ? 'rounded-2xl' : 'rounded-full'
      } ${fullWidth ? 'w-full flex' : 'flex-nowrap'}`}
    >
      {items.map((it) => {
        const active = it.value === value;
        return (
          <button
            key={String(it.value)}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(it.value)}
            className={`flex flex-col items-center justify-center px-3.5 transition-colors ${
              tall ? 'min-h-[48px] rounded-xl py-1.5' : 'h-8 rounded-full'
            } ${
              // Full-width options share the row and wrap their text, so none is pushed off-screen on phones.
              fullWidth ? 'min-w-0 flex-1 basis-0 whitespace-normal text-center' : 'shrink-0 whitespace-nowrap'
            } ${
              active
                ? 'bg-[var(--state-active)] text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--state-hover)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span className="inline-flex items-center gap-1.5 text-[13px] font-medium leading-tight">
              <span>{it.label}</span>
              {it.count !== undefined && (
                <span
                  className={`rounded-full px-1.5 text-[11px] font-medium tnum ${
                    active ? 'bg-white text-[#111111]' : 'bg-[var(--state-hover)] text-[var(--text-secondary)]'
                  }`}
                >
                  {it.count}
                </span>
              )}
            </span>
            {it.sub && (
              <span
                className={`mt-0.5 text-[11px] leading-tight ${
                  active ? 'text-[var(--text-secondary)]' : 'text-[var(--text-tertiary)]'
                }`}
              >
                {it.sub}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function RadioOption({
  title,
  description,
  selected,
  onClick,
  icon,
  right,
  disabled = false,
}: {
  title: string;
  description?: string;
  selected: boolean;
  onClick: () => void;
  icon?: React.ReactNode;
  right?: React.ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-pressed={selected}
      className={`flex w-full items-center gap-3.5 rounded-2xl border px-4 py-3.5 text-left transition-colors ${
        selected
          ? 'border-[rgba(218,220,224,0.55)] bg-[var(--state-hover)]'
          : 'border-[var(--border-default)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
      } ${disabled ? 'cursor-not-allowed opacity-50' : ''}`}
    >
      <span
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
          selected ? 'bg-white text-[#111111]' : 'border-[1.5px] border-[var(--text-tertiary)]'
        }`}
      >
        {selected && <Check size={12} strokeWidth={3} />}
      </span>
      {icon && <div className="shrink-0">{icon}</div>}
      <div className="min-w-0 flex-1">
        <div className="text-[14.5px] font-medium leading-snug text-[var(--text-primary)]">{title}</div>
        {description && (
          <div className="mt-0.5 text-[13px] leading-snug text-[var(--text-secondary)]">{description}</div>
        )}
      </div>
      {right && <div className="shrink-0">{right}</div>}
    </button>
  );
}

export function Switch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
        checked ? 'bg-[var(--accent-fg)]' : 'border-2 border-[var(--text-tertiary)] bg-[var(--bg-muted)]'
      }`}
    >
      <span
        className={`inline-block rounded-full transition-all ${
          checked ? 'h-5 w-5 translate-x-[24px] bg-[#0b2a5c]' : 'h-3.5 w-3.5 translate-x-[5px] bg-[var(--text-secondary)]'
        }`}
      />
    </button>
  );
}

export function CustomCheckbox({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] transition-colors ${
        checked
          ? 'bg-white text-[#111111]'
          : 'border-[1.5px] border-[var(--text-tertiary)] hover:border-[var(--text-secondary)]'
      }`}
    >
      {checked && <Check size={13} strokeWidth={3} />}
    </button>
  );
}

export function Tag({
  children,
  tone = 'neutral',
  icon,
}: {
  children: React.ReactNode;
  tone?: 'neutral' | 'brand' | 'accent' | 'success' | 'warning' | 'danger';
  icon?: React.ReactNode;
}) {
  const tones = {
    neutral: 'bg-[var(--state-hover)] text-[var(--text-secondary)]',
    brand: 'bg-white text-[#111111]',
    accent: 'bg-[var(--accent-soft)] text-[var(--accent-fg)]',
    success: 'bg-[var(--success-soft)] text-[var(--success-fg)]',
    warning: 'bg-[var(--warning-soft)] text-[var(--warning-fg)]',
    danger: 'bg-[var(--danger-soft)] text-[var(--danger-fg)]',
  }[tone];

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium leading-4 ${tones}`}
    >
      {icon}
      {children}
    </span>
  );
}

export function StatusBadge({
  status,
  customLabel,
}: {
  status: 'draf' | 'panduan' | 'selesai';
  customLabel?: string;
}) {
  const map = {
    draf: { dot: 'bg-[var(--text-tertiary)]', label: 'Draf' },
    panduan: { dot: 'bg-[var(--accent-fg)]', label: 'Sedang Dikerjakan' },
    selesai: { dot: 'bg-[var(--success-fg)]', label: 'Selesai' },
  }[status];

  return (
    <span className="inline-flex items-center gap-2 text-[12.5px] font-medium text-[var(--text-secondary)]">
      <span className={`h-2 w-2 rounded-full ${map.dot}`} />
      <span>{customLabel ?? map.label}</span>
    </span>
  );
}

export function Notice({
  kind = 'info',
  title,
  children,
  action,
}: {
  kind?: 'info' | 'success' | 'warning' | 'danger';
  title?: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  // Mirip banner kredit di Flow: kotak gelap bergaris tipis, ikon kecil berwarna.
  const icon = {
    info: <Info size={18} className="mt-0.5 shrink-0 text-[var(--accent-fg)]" />,
    success: <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-[var(--success-fg)]" />,
    warning: <ShieldAlert size={18} className="mt-0.5 shrink-0 text-[var(--warning-fg)]" />,
    danger: <AlertCircle size={18} className="mt-0.5 shrink-0 text-[var(--danger-fg)]" />,
  }[kind];
  const border = {
    info: 'border-[var(--border-strong)]',
    success: 'border-[rgba(109,213,140,0.35)]',
    warning: 'border-[rgba(253,214,99,0.35)]',
    danger: 'border-[rgba(242,139,130,0.4)]',
  }[kind];

  return (
    <div className={`flex items-start gap-3 rounded-2xl border ${border} bg-[var(--bg-surface)] px-4 py-3.5`}>
      {icon}
      <div className="min-w-0 flex-1">
        {title && <div className="mb-0.5 text-[14px] font-medium text-[var(--text-primary)]">{title}</div>}
        <div className="text-[13.5px] leading-relaxed text-[var(--text-secondary)]">{children}</div>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}

export function ProgressBar({
  fraction,
  height = 6,
}: {
  fraction: number;
  height?: number;
}) {
  const pct = Math.max(0, Math.min(100, Math.round(fraction * 100)));
  return (
    <div style={{ height }} className="w-full overflow-hidden rounded-full bg-[var(--state-hover)]">
      <div
        style={{ width: `${pct}%`, height: '100%' }}
        className="rounded-full bg-[var(--accent-fg)] transition-[width] duration-300"
      />
    </div>
  );
}

export function ToastViewport({ toasts }: { toasts: ToastMessage[] }) {
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed bottom-20 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2 md:bottom-6">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className="pointer-events-auto flex items-center gap-2.5 rounded-xl bg-[#e3e3e3] px-4 py-3 text-[14px] text-[#111111] shadow-[var(--shadow-lg)]"
        >
          {t.tone === 'danger' ? (
            <AlertCircle size={17} className="shrink-0 text-[#b3261e]" />
          ) : t.tone === 'info' ? (
            <Info size={17} className="shrink-0 text-[#0b57d0]" />
          ) : (
            <CheckCircle2 size={17} className="shrink-0 text-[#146c2e]" />
          )}
          <span>{t.title}</span>
        </div>
      ))}
    </div>
  );
}
