// The graphics card's answers, waited for. Where other pages keep the card busy, a browser puts off the work of a page
// that shows nothing new: "done" has come a minute after it was. What it is about to put on the screen it lets go first,
// though. So a page that stands still for an answer shows a dot meanwhile, one that cannot be seen, anew every 50 ms.

let bell: { device: GPUDevice; dot: HTMLCanvasElement; face: GPUCanvasContext; waiting: number } | null = null;
function ring(device: GPUDevice): NonNullable<typeof bell> {
  if (bell?.device === device) return bell;
  const dot = document.createElement("canvas"), face = dot.getContext("webgpu") as unknown as GPUCanvasContext;
  dot.width = dot.height = 1;
  dot.ariaHidden = "true";
  // (Not hidden from the browser, or it does nothing.)
  dot.style.cssText = "position: fixed; left: 0; top: 0; width: 1px; height: 1px; pointer-events: none; z-index: 9";
  face.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: "premultiplied" });
  return (bell = { device, dot, face, waiting: 0 });
}

/** `answer` (the card's work done, a buffer to be read), as soon as the card has it. */
export async function answered<T>(device: GPUDevice, answer: Promise<T>): Promise<T> {
  const mine = ring(device);
  if (!mine.waiting++) document.body.append(mine.dot);
  const show = () => {
    const orders = device.createCommandEncoder();
    orders.beginRenderPass({ colorAttachments: [{ view: mine.face.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store" }] }).end();
    device.queue.submit([orders.finish()]);
  };
  const again = setInterval(show, 50);
  try { return await answer; } finally { clearInterval(again); if (!--mine.waiting) mine.dot.remove(); }
}
export const workDone = (device: GPUDevice): Promise<void> => answered<void>(device, device.queue.onSubmittedWorkDone());
