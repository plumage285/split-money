// 這些都是公開值（會出現在前端程式碼中），可以用環境變數覆寫
export const SUPABASE_URL =
  import.meta.env.VITE_SUPABASE_URL ?? 'https://zpgywfxxcwgfnbcmerqd.supabase.co'
export const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_0ukl6pubqfRCKh4cbP_OaQ_9MWrxbSr'
export const LINE_CHANNEL_ID = import.meta.env.VITE_LINE_CHANNEL_ID ?? '2013455577'
