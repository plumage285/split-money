/** 伺服器錯誤碼對應的中文說明 */
export const errorText: Record<string, string> = {
  duplicate_name: '群組中已經有同名的成員',
  archived: '群組已封存',
  not_a_member: '你已經不是這個群組的成員',
  not_creator: '只有建立群組的人可以刪除群組',
  creator_cannot_leave: '建立群組的人不能退出，只能刪除群組',
  invalid_name: '群組名稱需要 1 到 50 個字',
  invalid_appearance: '不支援這個顏色或背景圖案',
  unsettled: '你在這個群組還有待收或待付的金額，結清後才能退出',
  invalid_splits: '分攤金額有誤',
  invalid_person: '有成員已經不在群組中',
  deleted: '這筆紀錄已經被刪除',
  already_in_family: '這個人已經屬於別的家庭，一個人只能在一個家庭',
  not_family_member: '只有這個家庭的成員可以修改家庭設定',
  family_not_found: '找不到這個家庭',
  invalid_head: '戶長必須是這個家庭的成員，而且在群組中',
  claimant_in_other_family: '這位虛擬成員屬於別的家庭，你要先退出自己的家庭才能認領',
  person_not_found: '找不到這個人',
  name_taken: '這個名稱已經有人使用，請換一個',
  invalid_display_name: '名稱需要 1 到 30 個字',
  invalid_avatar: '大頭貼檔案有誤，請重新上傳',
  group_unsettled: '還有人沒結清，結清後才能封存',
  member_unsettled: '這位成員還有待收或待付的金額，結清後才能移除',
  cannot_remove_creator: '不能移除建立群組的人',
  not_admin: '只有管理員可以使用管理後台',
  refund_exceeds: '退款加起來不能超過帳款金額',
  invalid_amount: '金額必須大於 0',
  not_found: '找不到這筆帳款',
  conflict: '這筆退款屬於別的帳款',
}

export function describeError(code: string | undefined) {
  return (code && errorText[code]) ?? code ?? '未知的錯誤'
}
