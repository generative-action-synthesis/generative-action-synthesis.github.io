const coverVideo = document.querySelector(".film-background");
const coverControl = document.querySelector(".film-control");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let playCover = !reducedMotion.matches;
let coverInView = false;

function updateCover() {
  coverControl.textContent = playCover ? "Pause background" : "Play background";
  if (!playCover || !coverInView || document.hidden) {
    coverVideo.pause();
    return;
  }
  coverVideo.play().catch((error) => {
    if (error.name !== "AbortError") {
      playCover = false;
      coverControl.textContent = "Play background";
    }
  });
}

coverControl.hidden = false;
coverControl.addEventListener("click", () => {
  playCover = !playCover;
  updateCover();
});
reducedMotion.addEventListener("change", (event) => {
  playCover = !event.matches;
  updateCover();
});
document.addEventListener("visibilitychange", updateCover);

const coverObserver = new IntersectionObserver(([entry]) => {
  coverInView = entry.isIntersecting && entry.intersectionRatio >= 0.18;
  updateCover();
}, { threshold: 0.18 });
coverObserver.observe(document.querySelector(".film-hero"));

const chapterLinks = [...document.querySelectorAll(".chapter-rail a")];
const chapterObserver = new IntersectionObserver((entries) => {
  const visibleChapter = entries.find((entry) => entry.isIntersecting);
  if (!visibleChapter) return;
  for (const link of chapterLinks) {
    if (link.hash === `#${visibleChapter.target.id}`) {
      link.setAttribute("aria-current", "location");
    } else {
      link.removeAttribute("aria-current");
    }
  }
}, { rootMargin: "-16% 0px -74% 0px" });
for (const link of chapterLinks) {
  chapterObserver.observe(document.querySelector(link.hash));
}

const supplementary = "https://generativeactionsynthesis.github.io";
for (const comparison of document.querySelectorAll("[data-compare]")) {
  const group = comparison.dataset.compare;
  const selector = comparison.querySelector("select");
  const videos = [...comparison.querySelectorAll("video")];
  const setTask = (initial = false) => {
    const task = selector.value;
    for (const video of videos) {
      const key = `${group}/${task}_${video.dataset.variant}`;
      video.poster = `${supplementary}/posters/${key}.jpg`;
      if (!initial) {
        video.pause();
        video.src = `${supplementary}/videos/${key}.mp4`;
        video.load();
      }
    }
  };
  setTask(true);
  selector.addEventListener("change", () => setTask());
  comparison.querySelector("[data-play-pair]").addEventListener("click", () => {
    for (const video of videos) {
      video.currentTime = 0;
      video.play().catch(() => {});
    }
  });
}
