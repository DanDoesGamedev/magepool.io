// Runs the CPU off the main thread so the page stays responsive while it test-fires shots.
import { planShot, planReaction } from './cpu.js';

onmessage = ({ data: msg }) => {
  const { kind, data, match, diff } = msg;
  postMessage(kind === 'shot' ? planShot(data, match, diff) : planReaction(data, match, diff));
};
