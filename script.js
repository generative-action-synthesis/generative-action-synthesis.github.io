const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const demo = document.querySelector("#demo");
let resumeDemo = !reducedMotion.matches;

const demoTitle = document.querySelector(".film-copy");
const titleHold = 3;
const titleFade = 1.5;
let titleFrame;

function syncDemoTitle() {
  cancelAnimationFrame(titleFrame);
  const elapsed = demo.currentTime - titleHold;
  const progress = Math.max(0, Math.min(1, elapsed / titleFade));
  const eased = progress * progress * (3 - 2 * progress);
  demoTitle.style.opacity = reducedMotion.matches ? Number(elapsed < 0) : 1 - eased;
  if (!demo.paused && !demo.ended && progress < 1) {
    titleFrame = requestAnimationFrame(syncDemoTitle);
  }
}

for (const event of ["playing", "pause", "seeked", "loadedmetadata"]) {
  demo.addEventListener(event, syncDemoTitle);
}
reducedMotion.addEventListener("change", syncDemoTitle);

new IntersectionObserver(([entry]) => {
  if (entry.isIntersecting && resumeDemo) {
    resumeDemo = false;
    demo.play().catch(() => {});
  } else if (!entry.isIntersecting && !demo.paused) {
    resumeDemo = true;
    demo.pause();
  }
}, { threshold: .12 }).observe(demo);

const chapters = Array.from(document.querySelectorAll(".chapter-links a"), (link) => ({
  link,
  section: document.querySelector(link.hash),
}));
const navigation = document.querySelector(".section-nav");

function updateChapter() {
  const readingLine = navigation.getBoundingClientRect().bottom + 84;
  const current = chapters.findLast(({ section }) => section.getBoundingClientRect().top < readingLine);
  for (const { link } of chapters) {
    if (link === current?.link) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
}

let chapterUpdate = null;
function scheduleChapterUpdate() {
  if (chapterUpdate !== null) return;
  chapterUpdate = requestAnimationFrame(() => {
    chapterUpdate = null;
    updateChapter();
  });
}
window.addEventListener("scroll", scheduleChapterUpdate, { passive: true });
window.addEventListener("resize", scheduleChapterUpdate);
updateChapter();

for (const gallery of document.querySelectorAll(".task-gallery")) {
  const picker = gallery.querySelector(".task-picker");
  picker.setAttribute("role", "group");
  const cards = [...gallery.querySelectorAll("[data-task]")];
  for (const [index, card] of cards.entries()) {
    card.id = `${gallery.id}-${card.dataset.task}`;
    card.hidden = index !== 0;
    const choice = document.createElement("button");
    choice.type = "button";
    choice.textContent = card.querySelector("h4").textContent;
    choice.setAttribute("aria-pressed", String(index === 0));
    choice.setAttribute("aria-controls", card.id);
    choice.addEventListener("click", () => {
      for (const panel of cards) {
        panel.hidden = panel !== card;
        if (panel.hidden) panel.querySelectorAll("video").forEach((video) => video.pause());
      }
      for (const button of picker.children) {
        button.setAttribute("aria-pressed", String(button === choice));
      }
    });
    picker.append(choice);
  }
  picker.hidden = false;
}

const stackedReplay = window.matchMedia("(max-width: 760px)");
for (const video of document.querySelectorAll(".replay-comparison video")) {
  const widePoster = video.poster;
  function updatePoster() {
    video.poster = stackedReplay.matches ? video.dataset.stackedPoster : widePoster;
  }
  updatePoster();
  stackedReplay.addEventListener("change", () => {
    updatePoster();
    const time = video.currentTime;
    const resume = !video.paused;
    if (time || resume) {
      video.addEventListener("loadedmetadata", () => {
        video.currentTime = Math.min(time, video.duration);
        if (resume) video.play().catch(() => {});
      }, { once: true });
      video.preload = "metadata";
    }
    video.load();
  });
}

const citationButton = document.querySelector("[data-copy-citation]");
const copyStatus = document.querySelector("[data-copy-status]");
if (navigator.clipboard?.writeText) {
  citationButton.hidden = false;
  citationButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(document.querySelector("#citation").textContent);
      citationButton.textContent = "Copied";
      copyStatus.textContent = "BibTeX copied to the clipboard";
    } catch {
      copyStatus.textContent = "Select the BibTeX text to copy it manually";
    }
  });
}

const methodVideo = document.querySelector("#method-video");
const methodControls = document.querySelector(".method-controls");
const methodPlay = document.querySelector("[data-method-play]");
const methodFullscreen = document.querySelector("[data-method-fullscreen]");
methodControls.hidden = false;
methodVideo.controls = false;
methodFullscreen.hidden = !document.fullscreenEnabled || !methodVideo.requestFullscreen;

function updateMethodPlay() {
  methodPlay.textContent = methodVideo.paused ? "Play animation" : "Pause animation";
}
for (const event of ["play", "pause", "ended"]) methodVideo.addEventListener(event, updateMethodPlay);

methodPlay.addEventListener("click", () => {
  if (methodVideo.paused) methodVideo.play().catch(() => {});
  else methodVideo.pause();
});
methodFullscreen.addEventListener("click", () => methodVideo.requestFullscreen().catch(() => {}));

if (!reducedMotion.matches) {
  const methodObserver = new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting) {
      methodObserver.disconnect();
      methodVideo.play().catch(() => {});
    }
  }, { threshold: .85 });
  methodObserver.observe(methodVideo);
}
