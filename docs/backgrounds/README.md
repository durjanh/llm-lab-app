# Camera backgrounds

Backgrounds for recording a video of the lab with your camera on: the site's navy and purple, "LLM Lab" and
`llm-lab.app` at the top left, a row of tokens with the next one predicted at the bottom right, and nothing behind the
middle, where you sit. 3840 × 2160 (16:9).

| File | Use it when |
| --- | --- |
| `llm-lab-background.jpg` | The text reads the right way round in your camera preview. |
| `llm-lab-background-mirrored.jpg` | The preview is mirrored (QuickTime's is), so the text would read backwards in a screen recording of it. |

On a Mac, with the camera on: Control Center → Video Effects → Background, then choose the image (macOS Sequoia or
later, Apple silicon). Zoom: Settings → Background & effects.

## Changing them

`background.html` draws the background. Open it in a browser window sized 1920 × 1080 and take a screenshot, or render
both files at twice that size with Playwright (`npm i playwright`, then `npx playwright install webkit`):

```js
const { webkit } = require('playwright');
(async () => {
  const browser = await webkit.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
  await page.goto('file://' + require('path').resolve('background.html'));
  await page.screenshot({ path: 'llm-lab-background.png' });
  await page.addStyleTag({ content: 'html { transform: scaleX(-1); }' });
  await page.screenshot({ path: 'llm-lab-background-mirrored.png' });
  await browser.close();
})();
```

Save them as JPEG (`sips -s format jpeg -s formatOptions 90 in.png --out out.jpg` on a Mac): a 4K PNG is about
7 MB, the JPEG about 0.5 MB, and every version stays in this public repository's history.
