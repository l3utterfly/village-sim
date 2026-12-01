# Village Sim

Village Sim is a Layla mini-app where ten villagers go about their day in a pixel-art village. Drop a pot of gold beside the road and watch what happens. One villager might take the coins while another hears the news secondhand and walks all the way there to find an empty spot.

Layla's on-device decision model, THX-01, chooses how each villager responds to hunger, tiredness, boredom, loneliness and fear. Tap any villager to see the question behind their last decision and how the model scored each answer.

## Trailer

<video src="./trailer/out/village-sim-trailer.mp4" controls playsinline preload="metadata" width="100%" aria-label="Village Sim gameplay trailer"></video>

Recorded from the running simulation with THX-01. The trailer is 92 seconds long and has no sound.

## How to play

1. **Follow a villager.** Tap someone on the map or choose their name in the side panel. Select **Follow** to keep them in view as they pick crops, buy a meal at the tavern or stop to talk. Expand a decision in the inspector to see the situation, the options and the answer they chose.
2. **Give the village something to talk about.** Open **Add to the map**, choose a fallen star, campfire, lost boot, pot of gold, fortune-teller or wolf, then tap a highlighted square to place it.
3. **Trace a rumour.** Tap the object you placed to see who spotted it, who heard about it from someone else and who has visited. Open a listener's inspector to see whether they believed the story. A muddy boot can become a giant's boot in the telling.

## How decisions work

Each villager has their own decision loop. The simulation tracks needs, coins and inventory, then offers actions the villager can actually take. A hungry villager with enough gold can consider a tavern meal. Someone carrying a mushroom can eat it on the spot.

The loop sends a short description of the situation and one question to `layla.classifier.decision.make()`. THX-01 scores the options in a single pass, and the villager takes the highest-scoring answer. Identical situations and questions reuse a cached answer. The inspector shows the scores and marks answers recalled from memory.

## Development

To run the React and TypeScript app in a browser, start Vite from the project root.

```bash
npm install
npm run dev
```

Browser development uses a mock Layla host. By default, it supplies repeatable simulated answers so you can explore the map and interface. To run THX-01 locally, supply the ONNX model at `scripts/thx01/thx01.onnx` and its tokenizer at `scripts/thx01/tokenizer/tokenizer.json`. The [model documentation](./scripts/thx01/README.md) lists the expected files and model checksum. Then start the local model server in a second terminal.

```bash
npm --prefix scripts install
npm run model
```

Reload the page. The header shows **THX-01 (local server)** when the browser connects to the server at `http://localhost:8787`.

Run `npm run build` to type-check and build the mini-app for Layla. Package the contents of `dist/` together, keeping `index.html`, `app.json` and the generated assets in their relative locations.

## Download Layla

Village Sim runs inside Layla on Android and iOS.

<p>
  <a href="https://play.google.com/store/apps/details?id=com.layla">
    <img src="./assets/google_badge.png" alt="Get Layla on Google Play" height="60">
  </a>
  &nbsp;&nbsp;
  <a href="https://apps.apple.com/us/app/layla/id6456886656">
    <img src="./assets/apple_badge.png" alt="Download Layla on the App Store" height="60">
  </a>
</p>
