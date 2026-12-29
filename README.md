# 討債集團

朋友出遊、聚會時的記帳與分帳工具。以 PWA 形式提供，iOS、Android、電腦瀏覽器都能使用。

完整規格請見 [SPEC.md](SPEC.md)。

## 技術

- 前端：React + TypeScript + Vite + vite-plugin-pwa，Dexie（離線資料）
- 後端：Supabase（Postgres、Auth、Edge Functions）
- 部署：前端在 Vercel，資料庫和伺服器函式在 Supabase
- 排程：GitHub Actions（每天更新匯率、定期喚醒 Supabase）

## 架構與部署位置

| 部分                                | 放在哪裡                | 怎麼更新                                 |
| ----------------------------------- | ----------------------- | ---------------------------------------- |
| 前端網頁（PWA）                     | Vercel                  | push 到 GitHub `main` 後 Vercel 自動部署 |
| 資料庫結構（`supabase/migrations`） | Supabase Postgres       | 手動執行 `npx supabase db push --remote` |
| 伺服器函式（`supabase/functions`）  | Supabase Edge Functions | 手動執行 `npx supabase functions deploy` |
| 排程（`.github/workflows`）         | GitHub Actions          | push 後自動生效                          |

伺服器函式：

| 函式           | 用途                                                                                                 |
| -------------- | ---------------------------------------------------------------------------------------------------- |
| `line-auth`    | LINE 登入：換授權碼、驗證 ID token、建立使用者和 session                                             |
| `update-rates` | 抓每天的匯率（[open.er-api.com](https://open.er-api.com)，免費、免金鑰），由 GitHub Actions 每天呼叫 |
| `scan-receipt` | 收據辨識：把照片送到 Gemini 讀出金額、店名和明細                                                     |

## 需要註冊的帳號

全部都用免費方案。

| 平台                                           | 用途                               | 要拿的東西                                           |
| ---------------------------------------------- | ---------------------------------- | ---------------------------------------------------- |
| [GitHub](https://github.com)                   | 放程式碼、跑 CI 和排程             | —                                                    |
| [Supabase](https://supabase.com)               | 資料庫、登入、伺服器函式           | Project URL、publishable key、Access token（CLI 用） |
| [Vercel](https://vercel.com)                   | 前端網頁                           | —                                                    |
| [LINE Developers](https://developers.line.biz) | LINE 登入                          | Channel ID、Channel secret                           |
| Google（Gemini API）                           | 收據辨識（不用這個功能可以不申請） | Gemini API 金鑰                                      |

## 第一次部署

### 1. Supabase

1. 在 Supabase 建立新專案（Region 選 Northeast Asia (Tokyo) 比較快）。
2. 到 **Project Settings → API Keys**，記下：
   - **Project URL**：`https://<project-ref>.supabase.co`，`<project-ref>` 就是專案代號。
   - **Publishable key**（`sb_publishable_` 開頭，舊版叫 anon key）：公開值，會出現在前端。
   - **Secret key / service_role key**：**不要**放進程式碼或傳給別人。伺服器函式會自動拿到，不用自己設定。
3. 到 **Authentication → URL Configuration**，Site URL 填 Vercel 的網址（例如 `https://<你的網域>.vercel.app`）。
4. 在本機登入 CLI 並連結專案：
   ```bash
   npx supabase login                          # 開瀏覽器授權；或到 Account → Access Tokens 建立 token
   npx supabase link --project-ref <project-ref>
   ```
5. 建立資料表：
   ```bash
   npx supabase db push --remote
   ```
   不加 `--remote` 會改到本機的資料庫。
6. 部署伺服器函式（`supabase/config.jsonc` 已經設好這三個函式不用 Supabase 的 JWT 驗證，函式自己會檢查登入）：
   ```bash
   npx supabase functions deploy line-auth
   npx supabase functions deploy update-rates
   npx supabase functions deploy scan-receipt
   ```
7. 設定函式的 secrets（見下方「Supabase 函式 secrets」），可以用指令或在後台 **Edge Functions → Secrets** 設定：
   ```bash
   npx supabase secrets set LINE_CHANNEL_ID=<Channel ID> LINE_CHANNEL_SECRET=<Channel secret>
   npx supabase secrets set GEMINI_API_KEY=<金鑰>
   ```
   不要把 secret 寫進檔案再 commit。

### 2. LINE Login

1. 到 [LINE Developers Console](https://developers.line.biz/console/) 用 LINE 帳號登入，建立一個 Provider。
2. 在 Provider 底下建立 **LINE Login** channel，App types 勾 **Web app**。
3. **Basic settings** 分頁可以看到 **Channel ID** 和 **Channel secret**。
4. **LINE Login** 分頁的 **Callback URL** 填：
   ```
   https://<你的網域>.vercel.app/auth/callback
   http://localhost:5173/auth/callback
   ```
5. 把 channel 從 **Developing** 改成 **Published**，不然只有 channel 的管理員能登入。
6. Channel ID 是公開值，寫在前端（`src/config.ts` 或 `VITE_LINE_CHANNEL_ID`）；Channel secret 只放在 Supabase 函式 secrets。
7. 網域不是上面兩個時，要另外設定 `LINE_REDIRECT_URIS`（見下方），否則登入會被拒絕。

### 3. Gemini API 金鑰（收據辨識）

1. 用 Google 帳號登入 Gemini API 的網站，建立 API 金鑰。
2. 免費方案就夠用，不用綁信用卡；限制是每分鐘和每天的次數。
3. 把金鑰設成 Supabase 函式 secret `GEMINI_API_KEY`。

每人每天能掃描幾次、要不要讀明細，在 app 的**管理後台 → 設定**調整，不用改 secret。

### 4. Vercel

1. 在 Vercel 用 GitHub 帳號登入，**Add New → Project**，匯入這個 repo。
2. Framework 選 **Vite**，Build Command `npm run build`，Output Directory `dist`（通常會自動偵測）。
3. 環境變數可以不設：預設值寫在 `src/config.ts`。換成自己的 Supabase 專案或 LINE channel 時，在 **Settings → Environment Variables** 設定下方的 `VITE_` 變數，或直接改 `src/config.ts`。
4. 部署完成後，之後每次 push 到 `main` 都會自動部署。
5. `vercel.json` 讓所有頁面路徑都回到 `index.html`，重新整理子頁面不會 404。

### 5. GitHub Actions

到 repo 的 **Settings → Secrets and variables → Actions** 新增：

| Secret              | 值                                             |
| ------------------- | ---------------------------------------------- |
| `SUPABASE_URL`      | Supabase 的 Project URL                        |
| `SUPABASE_ANON_KEY` | Supabase 的 publishable key（或舊版 anon key） |

用到這兩個 secret 的排程：

| Workflow                  | 什麼時候跑              | 做什麼                                    |
| ------------------------- | ----------------------- | ----------------------------------------- |
| `ci.yml`                  | 每次 push、pull request | lint、測試、打包                          |
| `update-rates.yml`        | 每天 08:30（台灣時間）  | 呼叫 `update-rates` 更新匯率              |
| `keep-supabase-alive.yml` | 每 5 天                 | 免費專案 7 天沒活動會暫停，定期發一次請求 |

這兩個排程都可以在 **Actions** 分頁手動執行（Run workflow）。

### 6. 設定系統管理員

管理後台只有 admin 看得到，app 裡不能把別人設成 admin。自己先用 LINE 登入一次，再到 Supabase 後台的 **SQL Editor** 執行：

```sql
update public.profiles set is_admin = true where display_name = '<你的名稱>';
```

## 環境變數與參數

### 前端（`VITE_`，公開值）

預設值寫在 `src/config.ts`，要覆寫時複製 `.env.example` 成 `.env.local`（不會被 commit），或設在 Vercel。

| 變數                            | 說明                     |
| ------------------------------- | ------------------------ |
| `VITE_SUPABASE_URL`             | Supabase Project URL     |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key |
| `VITE_LINE_CHANNEL_ID`          | LINE Login 的 Channel ID |

### Supabase 函式 secrets（不公開）

| Secret                  | 必填           | 用在           | 說明                                                                                         |
| ----------------------- | -------------- | -------------- | -------------------------------------------------------------------------------------------- |
| `LINE_CHANNEL_ID`       | 是             | `line-auth`    | LINE Login 的 Channel ID                                                                     |
| `LINE_CHANNEL_SECRET`   | 是             | `line-auth`    | LINE Login 的 Channel secret                                                                 |
| `LINE_REDIRECT_URIS`    | 否             | `line-auth`    | 允許的登入回呼網址，用逗號分隔。預設是正式網域和 `http://localhost:5173` 的 `/auth/callback` |
| `GEMINI_API_KEY`        | 用收據辨識才要 | `scan-receipt` | Gemini API 金鑰                                                                              |
| `GEMINI_MODEL`          | 否             | `scan-receipt` | 要用的 Gemini 模型，預設 `gemini-flash-lite-latest`                                          |
| `GEMINI_FALLBACK_MODEL` | 否             | `scan-receipt` | 主要模型失敗時改用的模型，預設 `gemini-3.1-flash-lite`；設成空字串就不用備用模型             |

`SUPABASE_URL`、`SUPABASE_ANON_KEY`、`SUPABASE_SERVICE_ROLE_KEY` 等由 Supabase 自動提供，不用設定。

查看目前設了哪些（只顯示名稱，不會顯示值）：

```bash
npx supabase secrets list
```

## 開發

```bash
npm install
cp .env.example .env.local   # 需要覆寫預設值時才要
npm run dev                  # 本機開發，http://localhost:5173
npm test                     # 前端測試
npm run lint                 # 檢查程式碼
npm run format               # 排版
npm run build                # 打包
```

### 修改資料庫

1. 在 `supabase/migrations/` 新增 SQL 檔，檔名用時間開頭（例如 `20261229020000_member_permissions.sql`），不要改已經套用過的檔案。
2. 在 `supabase/tests/` 補測試。每個測試檔在一個交易裡執行，最後 rollback，不會留下資料；全部通過時輸出 `all_tests_passed`。
3. 套用並測試：
   ```bash
   npx supabase db push --remote   # 套用到 Supabase 專案
   npm run test:db        # 對專案跑全部資料庫測試
   ```

`npx supabase db push --remote` 會直接改正式資料庫，建議先確認 migration 內容再執行。

### 修改伺服器函式

```bash
npx supabase functions deploy <函式名稱>
```

函式部署後立刻生效，不用等 Vercel。

## 正式上線的流程

1. 有資料庫變更時：`npx supabase db push --remote`，再 `npm run test:db`。
2. 有函式變更時：`npx supabase functions deploy <函式名稱>`。
3. `git push` 到 `main`：GitHub Actions 跑 CI，Vercel 自動部署前端。

資料庫和函式要比前端先更新，避免新版前端呼叫到還不存在的功能。
