// Make a handful of short, dry samples once. Filtered noise models the paper
// brushing over felt. Two closely spaced transients are the edge and flat face.
export function cardSample(rate, variant) {
  let seed = (variant + 1) * 45273;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
  const length = .088 + (variant % 4) * .009;
  const contact = length * .66;
  const samples = new Float32Array(Math.ceil(rate * (length + .108)));
  let bass = 0;
  let middle = 0;
  let top = 0;
  let flutter = 0;
  const coefficient = hz => 1 - Math.exp(-2 * Math.PI * hz / rate);
  const [low, mid, high, slow] = [270, 1450 + 53 * variant, 6000, 75].map(coefficient);
  for (let i = 0; i < samples.length; i++) {
    const time = i / rate;
    const white = noise();
    bass += low * (white - bass);
    middle += mid * (white - middle);
    top += high * (white - top);
    flutter += slow * (noise() - flutter);
    const slide = time < length ? Math.sin(Math.PI * time / length) ** 1.5 : 0;
    const paper = ((middle - bass) * .55 + (top - middle) * .22) * slide * (.72 + 1.7 * flutter);
    const t = time - contact;
    const edge = t > 0 ? (top - bass) * Math.exp(-t * 320) * .62 : 0;
    const landing = t - .006 - variant * .00055;
    const impact = landing > 0 ? Math.exp(-landing * 63) * Math.min(1, landing * 1200) *
      (.86 * bass + .29 * middle + .18 * Math.sin(landing * (1180 + 18 * variant) * (1 - landing * 2))) : 0;
    samples[i] = paper + edge + impact;
  }
  return samples;
}
