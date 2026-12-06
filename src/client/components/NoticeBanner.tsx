import { AlertCircle, AlertTriangle, Info, X } from 'lucide-react';
import React from 'react';
import { formatNotice, NoticeId } from '../../shared/legalTexts';

interface NoticeBannerProps {
  id: NoticeId;
  vars?: Record<string, string>;
  tone?: 'neutral' | 'warning' | 'danger' | 'info';
  action?: React.ReactNode;
  onDismiss?: () => void;
  className?: string;
}

export const NoticeBanner: React.FC<NoticeBannerProps> = ({
  id,
  vars,
  tone = 'neutral',
  action,
  onDismiss,
  className = '',
}) => {
  const text = formatNotice(id, vars);

  const toneStyles = {
    neutral: 'bg-slate-50 border-slate-200 text-slate-700',
    info: 'bg-sky-50/70 border-sky-200 text-slate-800',
    warning: 'bg-amber-50/80 border-amber-200 text-amber-950',
    danger: 'bg-red-50/80 border-red-200 text-red-950',
  }[tone];

  const Icon =
    tone === 'warning'
      ? AlertTriangle
      : tone === 'danger'
        ? AlertCircle
        : Info;

  return (
    <div
      role="status"
      data-notice-id={id}
      className={`flex items-start justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed ${toneStyles} ${className}`}
    >
      <div className="flex items-start gap-2.5">
        <Icon className="mt-0.5 h-4 w-4 shrink-0 opacity-75" aria-hidden="true" />
        <div>
          <span>{text}</span>
          {action && <div className="mt-2 flex flex-wrap items-center gap-2">{action}</div>}
        </div>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dispensar aviso"
          className="rounded p-1 text-slate-500 hover:bg-black/5 hover:text-slate-800"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
};
