# 人生週期表

把一生畫成一格一週的格子，用一句話請 AI 把未來的事記上去。全家（1–4 人）共用一個 6 位數密碼與同一份資料。

- 網頁：GitHub Pages（原生 HTML／CSS／JavaScript，沒有建置步驟，也不載入任何外部套件）
- 後端：Cloudflare Worker＋SQLite Durable Object（檢查密碼、保管 Claude API 金鑰與家庭資料）
- AI：網頁登入後直接呼叫 Claude API，只負責把一句話轉成結構化操作；日期、週數、次數全部由程式計算

> 這個 repo 是公開的。**不要**把姓名、生日、事項、密碼、API 金鑰或匯出的備份檔放進來。

## 更換 AI 模型

只改 `js/config.js` 這一處：

```js
export const AI = { model: 'claude-opus-5-5', effort: 'low', ... };
```

`refusalFallback: true` 表示模型拒答時由 Anthropic 自動改用備援模型（Haiku 不適用）；不需要可改成 `false`。

## 在自己的電腦上測試（假密碼、假金鑰、模擬 AI）

需要 Node.js 22 以上。

```bash
cd worker && npm install          # 只安裝開發工具 wrangler
cp .dev.vars.example .dev.vars    # 自行填入測試用的 6 位數密碼（此檔不會進 Git）
npx wrangler dev --port 8787 --ip 127.0.0.1
```

另開一個終端機：

```bash
npm run dev                       # http://localhost:8080
```

本機伺服器會把連線對象換成本機 Worker，AI 則由 `tools/mock-ai.mjs` 模擬，不會用到真正的額度。
在輸入框輸入「模擬401／模擬額度／模擬忙碌／模擬截斷／模擬拒絕／模擬斷線／模擬亂碼」可以看各種錯誤訊息。

測試：

```bash
npm test             # 核心邏輯、AI 回覆驗證、專案掃描
npm run test:tz      # 在三個時區各跑一次，結果必須相同
npm run test:worker  # 需要先啟動 wrangler dev：登入、鎖定、同時修改、版本
```

## 部署

| 步驟 | 做什麼 |
|---|---|
| 1 | 到 claude.ai「設定 > 帳單」把 Max 方案的 API 額度連結到一個 Console 組織。**不要**加付款方式、不要開自動加值。 |
| 2 | 在 Console 建立專用的 workspace，設定每月花費上限，並在裡面建立 API 金鑰。 |
| 3 | `cd worker && npx wrangler login` |
| 4 | `npx wrangler deploy`（網址為 `https://week.sean0704.workers.dev`） |
| 5 | 在**自己的終端機**設定兩個 Secret（依提示貼上，不會顯示在畫面上）：<br>`npx wrangler secret put FAMILY_PIN`（6 位數字）<br>`npx wrangler secret put ANTHROPIC_API_KEY` |
| 6 | 推送到 GitHub，並在 repo 的 Settings > Pages 選擇 `main` 分支根目錄 |
| 7 | 開啟 `https://sean0704.github.io/week/` 登入、建立成員 |

Worker 只接受來自 `https://sean0704.github.io` 的跨來源呼叫；如果換了網址，要同時改 `worker/wrangler.jsonc` 的 `ALLOWED_ORIGIN`、`index.html` 的 CSP 與 `js/config.js` 的 `WORKER_URL`。

## 日常維運

**忘記密碼／更換密碼**
`cd worker && npx wrangler secret put FAMILY_PIN` 輸入新密碼。立即生效；所有裝置的登入都會失效，需要用新密碼重新登入。資料不受影響。若正被鎖定，換密碼會同時解除鎖定。

**API 金鑰過期**
在 Console 建立新金鑰 → `npx wrangler secret put ANTHROPIC_API_KEY`。各裝置下次開啟網頁（或遇到金鑰失效時）會自動拿到新金鑰，不需要重新登入。

**API 金鑰外洩**
1. 先到 Console 撤銷舊金鑰（立刻止血）。
2. 建立新金鑰並更新 `ANTHROPIC_API_KEY`。
3. 同時更換 `FAMILY_PIN`——金鑰外洩代表密碼可能也外洩了。
4. 到 Console 檢查用量。workspace 的花費上限限制了最壞情況，而且沒有付款方式就不會被扣款。

**備份**
選單 >「備份與版本」>「下載備份檔」。建議每月一次。檔案**沒有加密**，請存在自己的電腦或私人雲端，不要放進這個 repo（`.gitignore` 已排除 `week-*.json`，但請不要依賴它）。

**還原**
- 剛剛做錯：結果卡上的「復原」。
- 之前的某次變更：「備份與版本」裡每一筆都可以單獨復原，或「還原到這版」。還原本身也是一個新版本，可以再還原回來。
- 資料全毀或搬家：「匯入備份」選擇先前下載的檔案。

系統保留最近 200 個版本，以及 90 天內每天的最後一版。

**AI 額度用完**
畫面會顯示「本月 AI 額度已用完」，下個帳單週期自動恢復。期間可用輸入框左邊的「＋」手動新增，其餘功能不受影響，也不會產生費用。

## 比較模型

```bash
node tests/ai-eval/run.mjs --dry      # 不呼叫 API，只檢查測試句並估算花費
ANTHROPIC_API_KEY=... node tests/ai-eval/run.mjs
```

會把 `tests/ai-eval/cases.mjs` 的 21 句分別送給 Opus 5.5、Sonnet 5.5、Haiku 5.5，列出正確率、回應時間與實際花費。
金鑰只從環境變數讀取；請在自己的終端機執行，並避免讓金鑰留在 shell 歷史紀錄（例如先 `read -s ANTHROPIC_API_KEY; export ANTHROPIC_API_KEY`）。

## 規則摘要

**格子**：每一列是一歲（從生日到下次生日前一天），每列固定 52 格。第 1–51 格各 7 天，第 52 格包含剩下的 8 天（跨過 2/29 時為 9 天），所以每個日期都恰好落在一格，不會逐年漂移。2/29 出生的人在平年以 2/28 為生日。

**日期**：一律以使用者裝置的當地日期為準，只存「年-月-日」，沒有時區換算。

**模糊的時間**：月初＝1–10 日、月中＝11–20 日、月底＝最後 7 天；只說月份＝整個月；寒假＝1/21–2/10、暑假＝7/1–8/31。「一月底出國七天」會排在一月的最後七天。沒說年份就取下一個還沒過的時間，並在結果下方以小字說明。

**週期事件**：從今天標到每位成員的預計壽命為止；每月 31 日在沒有 31 日的月份取當月最後一天。「大約還有 N 次」＝今天起到預計壽命之間的次數。

**成員**：內部以固定編號（m1、m2…）辨識，改稱呼或別名不影響事項。移除成員時，只屬於他的事項一併移除、多人事項把他移出，整個動作可以一次復原。「全家」的事項永遠包含當下的所有成員。

**同時修改**：兩台裝置改不同事項會自動合併；改到同一筆時，後送出的那一方會看到「這筆已被其他人修改」，資料不會被靜靜蓋掉。

**登入**：連續輸錯 5 次鎖定 15 分鐘，之後再犯依序為 1 小時、4 小時、24 小時；計數是全域的（不分 IP）。鎖定期間已登入的裝置照常使用。未勾「記住我」的登入在關閉分頁或 12 小時後失效；勾選後為 90 天，使用時自動延長。

## 已知限制

- 知道網址的人可以故意一直輸錯密碼，讓**新裝置**長時間無法登入（已登入的裝置不受影響），或用掉 Cloudflare 每日的免費請求數讓服務當天暫停。兩者都不會外洩資料，也不會產生費用。解法是更換密碼（同時解除鎖定）。
- 登入後 API 金鑰會交給該裝置的瀏覽器（只放在記憶體）。知道密碼的人就能取得金鑰，所以務必使用專用 workspace 與花費上限。
- GitHub Pages 無法設定 HTTP 標頭，因此無法禁止網頁被其他網站以框架嵌入（`frame-ancestors`）。
- 家庭資料不會存在裝置上，離線時無法開啟。
