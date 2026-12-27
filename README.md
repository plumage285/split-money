# 拆帳

朋友出遊、聚會時的記帳與分帳工具。以 PWA 形式提供，iOS、Android、電腦瀏覽器都能使用。

完整規格請見 [SPEC.md](SPEC.md)。

## 開發

```bash
npm install
cp .env.example .env.local   # 填入環境變數
npm run dev                  # 本機開發
npm test                     # 執行測試
npm run build                # 打包
```

## 技術

- 前端：React + TypeScript + Vite + vite-plugin-pwa
- 後端：Supabase（Postgres、Auth、Storage、Edge Functions）
- 部署：Vercel
