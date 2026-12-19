// Loaded on demand by formCheck.js as a module script (never at page load).
// Pinned third-party pose library; hands it to the classic scripts through one global.
import { FilesetResolver, PoseLandmarker } from 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs';
window.FormCheckVision = { FilesetResolver, PoseLandmarker };
window.dispatchEvent(new Event('formcheck-vision'));
