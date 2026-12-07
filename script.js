const chapterLinks = [...document.querySelectorAll(".chapter-links a")];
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
  const choices = comparison.querySelector(".task-options");
  const videos = [...comparison.querySelectorAll("video")];
  function setTask() {
    const task = choices.querySelector("input:checked").value;
    for (const video of videos) {
      const key = `${group}/${task}_${video.dataset.variant}`;
      video.poster = `${supplementary}/posters/${key}.jpg`;
      const source = `${supplementary}/videos/${key}.mp4`;
      if ((video.src || video.querySelector("source").src) === source) continue;
      video.pause();
      video.src = source;
      video.load();
    }
  }
  setTask();
  choices.addEventListener("change", setTask);
  comparison.querySelector("[data-play-pair]").addEventListener("click", () => {
    for (const video of videos) {
      video.currentTime = 0;
      video.play().catch(() => {});
    }
  });
}
