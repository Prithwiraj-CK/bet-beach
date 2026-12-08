/** An amount with one-tap sizes. `free` and `max` are known for demo money; a wallet shows neither. */
export function AmountField({ label, value, onChange, picks, free, max }: { label: string; value: string; onChange: (v: string) => void; picks: number[]; free: number | null; max: number | null }) {
  return (
    <div className="desk-amount">
      <div className="desk-label"><span>{label}</span>{free !== null && <small>Free ${free.toLocaleString('en-US', { maximumFractionDigits: 2 })}</small>}</div>
      <label className="desk-input">
        <span>$</span>
        <input inputMode="decimal" aria-label={label + ' (USDC)'} value={value} onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ''))} onFocus={(e) => e.target.select()} />
        <span>USDC</span>
      </label>
      <div className="desk-picks" role="group" aria-label="Quick amounts">
        {picks.map((a) => <button type="button" key={a} className="btn" aria-pressed={value === String(a)} onClick={() => onChange(String(a))}>${a}</button>)}
        {max !== null && <button type="button" className="btn" disabled={max <= 0} onClick={() => onChange(String(max))}>Max</button>}
      </div>
    </div>
  );
}
