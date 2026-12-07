const page = document.documentElement;
const themeToggle = document.querySelector(".theme-toggle");
const themeChoices = themeToggle.querySelectorAll("button");
const themeColor = document.querySelector('meta[name="theme-color"]');

function updateThemeControl() {
  const theme = page.dataset.theme || "light";
  for (const choice of themeChoices) {
    choice.setAttribute("aria-pressed", String(choice.dataset.themeChoice === theme));
  }
  themeColor.content = getComputedStyle(page).getPropertyValue("--background").trim();
}

updateThemeControl();
themeToggle.hidden = false;
for (const choice of themeChoices) {
  choice.addEventListener("click", () => {
    const theme = choice.dataset.themeChoice;
    page.dataset.theme = theme;
    updateThemeControl();
    try {
      localStorage.setItem("gas-pixel-theme", theme);
    } catch {
      // Keep the selected theme for this page when storage is unavailable.
    }
  });
}

const chapterLinks = [...document.querySelectorAll(".chapter-links a")];
const chapterObserver = new IntersectionObserver((entries) => {
  const visibleChapter = entries.find((entry) => entry.isIntersecting);
  if (!visibleChapter) return;
  const activeId = visibleChapter.target.id === "top" ? "demo-chapter" : visibleChapter.target.id;
  for (const link of chapterLinks) {
    if (link.hash === `#${activeId}`) {
      link.setAttribute("aria-current", "location");
    } else {
      link.removeAttribute("aria-current");
    }
  }
}, { rootMargin: "-16% 0px -74% 0px" });
chapterObserver.observe(document.querySelector(".site-header"));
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
