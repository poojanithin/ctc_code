'use client';
/**
 * OutreachComposeModal
 *
 * Small modal that appears when the hirer clicks "Reach out" on a match card.
 * Shows a pre-filled subject and message that the hirer can edit before sending.
 * The platform sends the email via SendGrid — hirer's real email is never exposed.
 */
import { useState } from 'react';

interface Props {
  open: boolean;
  candidateName: string;
  companyName: string;
  roleTitle: string;
  onSend: (subject: string, message: string) => Promise<void>;
  onClose: () => void;
}

export default function OutreachComposeModal({ open, candidateName, companyName, roleTitle, onSend, onClose }: Props) {
  const [subject, setSubject] = useState(
    `Hi ${candidateName} — ${companyName} would like to connect about ${roleTitle}`
  );
  const [message, setMessage] = useState(
    `We matched on CutTheCrap and I'd like to learn more about your experience. Would you be open to a quick conversation?\n\nLooking forward to hearing from you.`
  );
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSend = async () => {
    if (!subject.trim() || !message.trim()) {
      setError('Subject and message are required.');
      return;
    }
    setSending(true);
    setError(null);
    try {
      await onSend(subject.trim(), message.trim());
    } catch (e) {
      setError('Failed to send. Please try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 bg-black/30 z-50" onClick={onClose} />
      <div className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-white rounded-[var(--radius-lg)] w-full max-w-lg p-6 z-50 shadow-xl" style={{ border: '0.5px solid var(--border)' }}>
        <h3 className="font-syne text-base font-extrabold m-0 mb-1">Reach out to {candidateName}</h3>
        <p className="text-xs text-gray-500 m-0 mb-4">This email is sent via CutTheCrap. Your real email is not shared. The candidate can reply through the platform.</p>

        {error && (
          <p className="text-xs text-red-600 bg-red-50 rounded-[var(--radius-md)] px-3 py-2 mb-3 m-0">{error}</p>
        )}

        <label className="block text-[11px] uppercase tracking-wider text-gray-400 font-semibold mb-1">Subject</label>
        <input
          type="text"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          className="w-full rounded-[var(--radius-md)] px-3 py-2 text-sm mb-4 outline-none"
          style={{ border: '0.5px solid var(--border)' }}
        />

        <label className="block text-[11px] uppercase tracking-wider text-gray-400 font-semibold mb-1">Message</label>
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={5}
          className="w-full rounded-[var(--radius-md)] px-3 py-2 text-sm mb-4 outline-none resize-y"
          style={{ border: '0.5px solid var(--border)' }}
        />

        <p className="text-[10px] text-gray-400 m-0 mb-4">
          Sent from: noreply@cutthecrap.io · Reply-to: masked relay address · Expires in 30 days
        </p>

        <div className="flex justify-end gap-2">
          <button
            onClick={onClose}
            disabled={sending}
            className="rounded-[var(--radius-md)] px-4 py-2 text-sm font-medium bg-white cursor-pointer"
            style={{ border: '0.5px solid var(--border)' }}
          >
            Cancel
          </button>
          <button
            onClick={handleSend}
            disabled={sending || !subject.trim() || !message.trim()}
            className="rounded-[var(--radius-md)] px-4 py-2 text-sm font-semibold text-white cursor-pointer border-none disabled:opacity-50"
            style={{ background: 'var(--teal)' }}
          >
            {sending ? 'Sending...' : 'Send'}
          </button>
        </div>
      </div>
    </>
  );
}
