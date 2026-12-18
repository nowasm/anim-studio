"use strict";

class SequencePlayer extends HTMLElement {
  connectedCallback() {
    if (!this.controls) this.initialize();
    if (!this.images && !this.loading && !this.error) this.loadFrames();
    document.addEventListener("visibilitychange", this.onVisibilityChange);
  }

  disconnectedCallback() {
    queueMicrotask(() => {
      if (this.isConnected) return;
      this.pause();
      document.removeEventListener("visibilitychange", this.onVisibilityChange);
    });
  }

  initialize() {
    this.innerHTML = `
      <div class="sequence-surface"><canvas hidden aria-label="透明序列帧画面"></canvas></div>
      <div class="sequence-controls">
        <div class="sequence-toolbar">
          <button type="button" data-play>播放</button>
          <button type="button" data-replay>重播</button>
          <button type="button" data-prev>上一帧</button>
          <button type="button" data-next>下一帧</button>
          <label><input type="checkbox" data-loop-control>循环播放</label>
        </div>
        <input class="sequence-timeline" type="range" min="1" max="1" step="1" value="1" aria-label="跳转到序列帧">
        <div class="sequence-info">
          <span class="sequence-status" role="status"></span>
          <span class="sequence-counter"></span>
          <button class="button quiet" type="button" data-retry hidden>重新加载</button>
        </div>
      </div>`;
    this.canvas = this.querySelector("canvas");
    this.context = this.canvas.getContext("2d");
    this.status = this.querySelector(".sequence-status");
    this.counter = this.querySelector(".sequence-counter");
    this.timeline = this.querySelector(".sequence-timeline");
    this.loopControl = this.querySelector("[data-loop-control]");
    this.playButton = this.querySelector("[data-play]");
    this.replayButton = this.querySelector("[data-replay]");
    this.prevButton = this.querySelector("[data-prev]");
    this.nextButton = this.querySelector("[data-next]");
    this.retryButton = this.querySelector("[data-retry]");
    this.controls = [this.playButton, this.replayButton, this.prevButton, this.nextButton, this.timeline, this.loopControl];
    this.loopControl.checked = this.dataset.loop === "true";
    this.index = 0;
    this.onVisibilityChange = () => {
      cancelAnimationFrame(this.raf);
      this.raf = null;
      this.nextFrameAt = null;
      if (!document.hidden && this.playing) this.schedule();
    };
    this.playButton.addEventListener("click", () => this.playing ? this.pause() : this.play());
    this.replayButton.addEventListener("click", () => {
      this.seek(0);
      this.play();
    });
    this.prevButton.addEventListener("click", () => this.step(-1));
    this.nextButton.addEventListener("click", () => this.step(1));
    this.timeline.addEventListener("input", () => this.seek(this.timeline.valueAsNumber - 1));
    this.loopControl.addEventListener("change", () => this.updateControls());
    this.retryButton.addEventListener("click", () => this.loadFrames());
    this.updateControls();
  }

  async loadFrames() {
    this.error = false;
    this.loading = true;
    this.retryButton.hidden = true;
    const run = Symbol();
    this.loadingRun = run;
    let loaded = 0;
    try {
      const fps = Number(this.dataset.fps);
      const paths = JSON.parse(this.dataset.frames);
      if (!Array.isArray(paths) || !paths.length || !Number.isFinite(fps) || fps < 1 || fps > 60 ||
        paths.some(url => typeof url !== "string" || !url.startsWith("/") || url.startsWith("//") || url.includes("\\"))) {
        throw new Error("Invalid exported sequence metadata.");
      }
      this.frameTime = 1000 / fps;
      this.status.textContent = `正在加载 0 / ${paths.length} 帧`;
      const images = await Promise.all(paths.map(async path => {
        const image = new Image();
        image.src = path;
        await image.decode();
        loaded++;
        if (this.loadingRun === run) this.status.textContent = `正在加载 ${loaded} / ${paths.length} 帧`;
        return image;
      }));
      this.images = images;
      this.canvas.width = images[0].naturalWidth;
      this.canvas.height = images[0].naturalHeight;
      this.canvas.hidden = false;
      this.timeline.max = String(images.length);
      this.status.textContent = `${fps} FPS`;
      this.drawFrame(0);
      if (this.isConnected && this.dataset.autoplay === "true") this.play();
    } catch {
      this.loadingRun = null;
      this.images = null;
      this.error = true;
      this.status.textContent = "序列帧加载失败";
      this.retryButton.hidden = false;
    } finally {
      this.loading = false;
      this.updateControls();
    }
  }

  drawFrame(index) {
    this.index = index;
    const image = this.images[index];
    const { width, height } = this.canvas;
    const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
    const drawWidth = image.naturalWidth * scale;
    const drawHeight = image.naturalHeight * scale;
    this.context.clearRect(0, 0, width, height);
    this.context.drawImage(image, (width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
    this.timeline.value = String(index + 1);
    this.counter.textContent = `第 ${index + 1} / ${this.images.length} 帧`;
    this.updateControls();
  }

  seek(index) {
    if (!this.images || !Number.isInteger(index)) return;
    this.pause();
    this.drawFrame(Math.min(this.images.length - 1, Math.max(0, index)));
  }

  step(offset) {
    if (!this.images) return;
    const count = this.images.length;
    const next = this.index + offset;
    this.seek(this.loopControl.checked ? (next + count) % count : next);
  }

  play() {
    if (!this.images || this.playing) return;
    if (!this.loopControl.checked && this.index === this.images.length - 1) this.drawFrame(0);
    this.playing = true;
    this.nextFrameAt = null;
    this.updateControls();
    this.schedule();
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.raf = null;
    this.nextFrameAt = null;
    this.updateControls();
  }

  schedule() {
    if (this.playing && !document.hidden && this.raf == null) {
      this.raf = requestAnimationFrame(now => this.tick(now));
    }
  }

  tick(now) {
    this.raf = null;
    if (!this.playing || document.hidden) return;
    if (this.nextFrameAt === null) this.nextFrameAt = now + this.frameTime;
    if (now + 0.5 >= this.nextFrameAt) {
      const next = this.index + 1;
      if (next === this.images.length && !this.loopControl.checked) {
        this.pause();
        return;
      }
      this.drawFrame(next % this.images.length);
      // Keep the cadence without skipping exported frames when the browser stalls.
      if (now - this.nextFrameAt >= this.frameTime) this.nextFrameAt = now;
      this.nextFrameAt += this.frameTime;
    }
    this.schedule();
  }

  updateControls() {
    for (const control of this.controls) control.disabled = !this.images;
    if (this.images && !this.loopControl.checked) {
      this.prevButton.disabled = this.index === 0;
      this.nextButton.disabled = this.index === this.images.length - 1;
    }
    this.playButton.textContent = this.playing ? "暂停" : "播放";
  }
}

customElements.define("sequence-player", SequencePlayer);
