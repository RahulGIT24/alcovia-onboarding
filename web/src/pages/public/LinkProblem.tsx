// Shown when a link is invalid (404), expired, or already used (410).
const REASON_TEXT: Record<string, string> = {
  invalid: 'This link is not valid. Please use the latest link we sent you.',
  expired: 'This link has expired. Your Alcovia coordinator will send you a fresh one shortly.',
  used: 'This form has already been submitted. Thank you!',
};

export function LinkProblem({ reason }: { reason: string }) {
  return (
    <div className="public">
      <div className="brand">Alcovia</div>
      <div className="card"><h1>{reason === 'used' ? 'All done' : 'Link problem'}</h1><p>{REASON_TEXT[reason] ?? REASON_TEXT.invalid}</p></div>
    </div>
  );
}
