import { onPage } from "./page";

/**
 * Plays a `[data-transcript]` window's turns one by one when it comes into
 * view, and again on Replay. Any component that shows a transcript imports
 * this module; a module runs once however many import it, so a page with two
 * transcripts sets each up once. With reduced motion every turn simply shows,
 * and Replay stays hidden, since it would have nothing to play.
 */
onPage((signal) => {
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  for (const el of document.querySelectorAll<HTMLElement>("[data-transcript]")) {
    const turns = [...el.querySelectorAll<HTMLElement>(".turn")];
    const replay = el.querySelector<HTMLButtonElement>("[data-replay]");
    let timers: number[] = [];
    let replayed = false;
    const play = () => {
      for (const timer of timers) clearTimeout(timer);
      if (still.matches) return;
      el.dataset.playing = "true";
      // Inside a tray that peels open, wait for the tray: two entrances at
      // once compete for the eye. A tray already open on arrival has no peel.
      const tray = el.closest("[data-peel]");
      const start = tray && !tray.hasAttribute("data-instant") && !replayed ? 950 : 250;
      replayed = true;
      for (const turn of turns) delete turn.dataset.shown;
      timers = turns.map((turn, i) =>
        window.setTimeout(
          () => {
            turn.dataset.shown = "true";
          },
          start + i * 1400,
        ),
      );
    };
    // With motion, the turns wait hidden for their entrance instead of
    // showing and then fading out when it starts.
    if (!still.matches) el.dataset.playing = "true";
    if (replay) {
      replay.addEventListener("click", play, { signal });
      const show = () => {
        replay.hidden = still.matches;
      };
      show();
      still.addEventListener("change", show, { signal });
    }
    const seen = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        seen.disconnect();
        play();
      },
      { threshold: 0.5 },
    );
    seen.observe(el);
    signal.addEventListener("abort", () => {
      seen.disconnect();
      for (const timer of timers) clearTimeout(timer);
    });
  }
});
