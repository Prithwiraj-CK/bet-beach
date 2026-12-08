import { qualityChoices, useGraphics } from '../game/graphics';

const descriptions = {
  auto: 'Auto uses High on a capable computer, and Low on phones and older graphics cards.',
  low: 'Lightweight materials and contact shadows. Desktop clarity rises when frame times allow.',
  medium: 'Detailed surface normals, reflections, real shadows and nearby character detail.',
  high: 'Full materials, architectural trim and distant character detail. The resort balances resolution for smoother play.',
  ultra: 'High detail with additional ambient occlusion on WebGL 2. Resolution adapts to frame time.',
};
const label = (value: string) => value[0].toUpperCase() + value.slice(1);

export function GraphicsSettings() {
  const { choice, effective, select } = useGraphics();
  return <div className="graphics-settings">
    <label className="help-row graphics-choice">
      <span>Graphics quality</span>
      <select value={choice} onChange={event => {
        const next = qualityChoices.find(value => value === event.currentTarget.value);
        if (next) select(next);
      }}>
        {qualityChoices.map(value => <option key={value} value={value}>{label(value)}</option>)}
      </select>
    </label>
    <p className="small muted" role="status">Active preset: {effective ? label(effective) : 'Detecting…'}</p>
    <p className="small muted">{descriptions[choice]} Applies immediately and saves on this browser.</p>
  </div>;
}
