import { gsap } from "gsap";
import { Flip } from "gsap/Flip";

gsap.registerPlugin(Flip);

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export { gsap, Flip };
