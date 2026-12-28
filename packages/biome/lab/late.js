// Stands in the pages that are drawn live as it is (`<!-- late -->`, ../vite.config.ts). What a page says when it cannot go on lies in its
// start script: this is for when that script does not come.
addEventListener("error", ({ target }) => {
  if (!(target instanceof HTMLScriptElement) || document.getElementById("late")) return;
  const box = document.createElement("div"), again = document.createElement("button"), home = document.createElement("a");
  box.id = "late";
  box.setAttribute("role", "alert");
  box.style.cssText = "position:fixed;inset:0;z-index:20;width:fit-content;height:fit-content;box-sizing:border-box;max-width:calc(100vw - 32px);margin:auto;padding:18px 22px;border-radius:18px;background:#10160ff2;color:#f4f1e6;font:500 16px/1.5 ui-sans-serif,system-ui,sans-serif;text-align:center";
  again.textContent = "Try again";
  again.style.cssText = "margin:0 14px 0 0;padding:10px 18px;border:0;border-radius:12px;background:#f4f1e6;color:#141a15;font:inherit;font-weight:600;cursor:pointer";
  again.addEventListener("click", () => location.reload());
  home.href = "./";
  home.textContent = "To the front page";
  home.style.color = "inherit";
  const ways = document.createElement("div");
  ways.style.marginTop = "12px";
  ways.append(again, home);
  box.append("This page could not start: one of its files did not arrive.", ways);
  document.body.append(box);
}, true);
