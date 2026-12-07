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

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const demo = document.querySelector("#demo");
let resumeDemo = !reducedMotion.matches;
const demoObserver = new IntersectionObserver(([entry]) => {
  if (entry.isIntersecting && resumeDemo) {
    resumeDemo = false;
    demo.play().catch(() => {});
  } else if (!entry.isIntersecting && !demo.paused) {
    resumeDemo = true;
    demo.pause();
  }
}, { threshold: .12 });
demoObserver.observe(demo);

const chapterLinks = [...document.querySelectorAll(".chapter-links a")];
const chapterObserver = new IntersectionObserver((entries) => {
  const current = entries.find((entry) => entry.isIntersecting);
  if (!current) return;
  for (const link of chapterLinks) {
    if (link.hash === `#${current.target.id}`) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
}, { rootMargin: "-16% 0px -72% 0px" });
for (const link of chapterLinks) chapterObserver.observe(document.querySelector(link.hash));

const pipeline = document.querySelector("[data-pipeline]");
const pipelineSteps = [...pipeline.querySelectorAll("[data-stage]")];
const pipelinePanels = [...pipeline.querySelectorAll("img")];
let pipelineTimers = [];
function showPipeline(step) {
  pipeline.dataset.active = String(step);
  pipelineSteps.forEach((button) => {
    button.setAttribute("aria-pressed", String(Number(button.dataset.stage) === step));
  });
  pipelinePanels.forEach((panel, index) => {
    panel.classList.toggle("revealed", index < step);
  });
}

function stopPipeline() {
  pipelineTimers.forEach(clearTimeout);
  pipelineTimers = [];
}

function playPipeline() {
  stopPipeline();
  showPipeline(1);
  pipelineTimers = [setTimeout(() => showPipeline(2), 1450), setTimeout(() => showPipeline(3), 2900)];
}

showPipeline(reducedMotion.matches ? 3 : 1);
pipeline.querySelector(".pipeline-controls").hidden = false;
const pipelineObserver = new IntersectionObserver(([entry]) => {
  if (!entry.isIntersecting) return;
  pipelineObserver.disconnect();
  if (!reducedMotion.matches) playPipeline();
}, { threshold: .18 });
pipelineObserver.observe(pipeline);

pipelineSteps.forEach((button) => button.addEventListener("click", () => {
  pipelineObserver.disconnect();
  stopPipeline();
  showPipeline(Number(button.dataset.stage));
}));
pipeline.querySelector("[data-pipeline-replay]").addEventListener("click", () => {
  pipelineObserver.disconnect();
  if (reducedMotion.matches) showPipeline(3);
  else playPipeline();
});

for (const gallery of document.querySelectorAll(".task-gallery")) {
  const strip = gallery.querySelector(".task-strip");
  const cards = [...strip.querySelectorAll("[data-task]")];
  const previous = gallery.querySelector('[data-gallery-direction="-1"]');
  const next = gallery.querySelector('[data-gallery-direction="1"]');
  function syncNavigation() {
    previous.disabled = strip.scrollLeft < 2;
    next.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 2;
  }

  for (const button of [previous, next]) {
    button.addEventListener("click", () => {
      const step = cards[1].offsetLeft - cards[0].offsetLeft;
      strip.scrollBy({
        left: Number(button.dataset.galleryDirection) * step,
        behavior: reducedMotion.matches ? "instant" : "smooth",
      });
    });
  }
  strip.addEventListener("scroll", syncNavigation, { passive: true });
  new ResizeObserver(syncNavigation).observe(strip);
  syncNavigation();
}

const replayMode = document.querySelector("[data-replay-mode]");
function updateReplayMode() {
  for (const card of document.querySelectorAll("#replay [data-task]")) {
    const video = card.querySelector("[data-robot]");
    const key = `${card.dataset.task}-${replayMode.value}`;
    const source = new URL(`media/tasks/${key}.mp4`, document.baseURI).href;
    if ((video.src || video.querySelector("source").src) === source) continue;
    video.pause();
    video.poster = `assets/tasks/${key}.jpg`;
    video.src = source;
    video.load();
    card.querySelector("[data-robot-label]").textContent =
      replayMode.value === "state" ? "Robot replay · glove state" : "Robot replay · synthesized action";
  }
}
updateReplayMode();
replayMode.addEventListener("change", updateReplayMode);
