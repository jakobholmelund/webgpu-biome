/** What the sky's own light (about 12 at its brightest) is multiplied by for a three.js scene with a sun of about 3. */
export const SKY_HDR_GAIN = 0.24;
/** What the finished sky has everywhere, also before its first frame is there and at night. */
export const LEAST_BLUE = [0.03, 0.06, 0.12] as const;
/** The same under a closed grey sky: slate, or the dark of it would be blue. */
export const LEAST_GREY = [0.032, 0.036, 0.042] as const;
