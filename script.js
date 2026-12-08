const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const demo = document.querySelector("#demo");
let resumeDemo = !reducedMotion.matches;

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

// Task carousels: the arrows move one card; the track also scrolls by swipe and keyboard.
function setupCarousel(section) {
  const track = section.querySelector(".carousel-track");
  const prev = section.querySelector("[data-carousel-prev]");
  const next = section.querySelector("[data-carousel-next]");
  const step = () => track.querySelector(".task-card").getBoundingClientRect().width + parseFloat(getComputedStyle(track).columnGap);
  // aria-disabled rather than disabled: a disabled button would drop keyboard focus at either end.
  const setAvailable = (button, available) => button.setAttribute("aria-disabled", String(!available));
  const update = () => {
    setAvailable(prev, track.scrollLeft > 2);
    setAvailable(next, track.scrollLeft + track.clientWidth < track.scrollWidth - 2);
  };
  for (const [button, direction] of [[prev, -1], [next, 1]]) {
    button.addEventListener("click", () => {
      if (button.getAttribute("aria-disabled") !== "true") track.scrollBy({ left: direction * step() });
    });
  }
  track.addEventListener("scroll", update, { passive: true });
  window.addEventListener("resize", update);
  section.querySelector(".carousel-controls").hidden = false;
  update();
}
document.querySelectorAll(".carousel").forEach(setupCarousel);
// Without JS the clips keep native controls; with JS, paired playback takes over.
document.querySelectorAll(".task-card video").forEach((video) => { video.controls = false; });

// Paired playback: a card's two clips play muted while the card is on screen. The clips
// differ in length, so the shorter one holds its last frame and both restart together.
const PAIR_ICONS = {
  pause: '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="1.5" width="3" height="9" rx=".6" fill="currentColor"/><rect x="7" y="1.5" width="3" height="9" rx=".6" fill="currentColor"/></svg>',
  play: '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 1.5v9l7.5-4.5z" fill="currentColor"/></svg>',
};
const pairVideos = (card) => [...card.querySelectorAll(".task-pair video")];

function setPairToggle(card, paused) {
  const toggle = card.querySelector(".pair-toggle");
  toggle.innerHTML = paused ? PAIR_ICONS.play : PAIR_ICONS.pause;
  toggle.setAttribute("aria-label", `${paused ? "Play" : "Pause"} ${card.querySelector("h4").textContent}`);
}

function playPair(card, restart) {
  const videos = pairVideos(card);
  if (restart || videos.every((video) => video.ended)) videos.forEach((video) => { video.currentTime = 0; });
  // play() on an ended clip would restart it alone and break the pairing.
  videos.forEach((video) => { if (!video.ended) video.play().catch(() => {}); });
}

function pausePair(card) {
  pairVideos(card).forEach((video) => video.pause());
}

const pairObserver = new IntersectionObserver((entries) => {
  for (const { target: card, isIntersecting } of entries) {
    card.dataset.visible = String(isIntersecting);
    if (!isIntersecting) pausePair(card);
    else if (!reducedMotion.matches && card.dataset.userPaused !== "true") playPair(card, false);
  }
}, { threshold: .6 });

function setupPairPlayback(card) {
  const videos = pairVideos(card);
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "pair-toggle";
  card.querySelector(".task-pair").append(toggle);
  setPairToggle(card, true);
  toggle.addEventListener("click", () => {
    const paused = videos.every((video) => video.paused);
    card.dataset.userPaused = String(!paused);
    if (paused) playPair(card, false);
    else pausePair(card);
  });
  for (const video of videos) {
    // The button reflects what the clips actually do; a browser may refuse play() (e.g. iOS Low Power Mode).
    for (const type of ["play", "pause", "ended"]) {
      video.addEventListener(type, () => setPairToggle(card, videos.every((v) => v.paused)));
    }
    video.addEventListener("ended", () => {
      if (videos.every((v) => v.ended) && card.dataset.visible === "true" && card.dataset.userPaused !== "true") playPair(card, true);
    });
  }
  pairObserver.observe(card);
}
document.querySelectorAll(".task-card").forEach(setupPairPlayback);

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
