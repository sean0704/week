// Claude structured output 的 JSON schema。
// 為了避開「聯集型別參數上限」，不使用 null：數字用 0、字串用 "" 或 "none" 代表「沒有指定」。

const str = (description) => ({ type: 'string', description });
const int = (description) => ({ type: 'integer', description });
const en = (values, description) => ({ type: 'string', enum: values, description });
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

export const WHEN_SCHEMA = obj({
  type: en(['none', 'once', 'recurring', 'age'], 'none＝不變更時間（僅 update 可用）；once＝單次；recurring＝週期；age＝依年齡的人生里程碑'),
  year_ref: en(['unspecified', 'absolute', 'offset'], '年份怎麼說的：沒說／西元年／相對今年（明年＝offset 1、去年＝offset -1、今年＝offset 0）'),
  year_value: int('year_ref 為 absolute 時填西元年；offset 時填差幾年；否則填 0'),
  month: int('1–12；沒說填 0'),
  day: int('1–31；沒說填 0'),
  part: en(['none', 'early', 'mid', 'late'], '月初／上旬＝early、月中／中旬＝mid、月底／下旬＝late'),
  season: en(['none', 'winter_break', 'summer_break', 'spring', 'summer', 'autumn', 'winter'], '寒假、暑假或四季'),
  relative_unit: en(['none', 'day', 'week', 'month', 'year'], '相對今天的說法：三天後＝day、下週＝week、下個月＝month'),
  relative_amount: int('相對的數量，例如下週＝1、三天後＝3、上個月＝-1；沒有填 0'),
  weekday: int('星期幾，1＝週一 … 7＝週日；沒說填 0'),
  duration_days: int('持續幾天，例如出國七天＝7；沒說填 0'),
  every: int('週期的間隔數，例如每三年＝3、每年＝1；不是週期填 0'),
  unit: en(['none', 'year', 'month', 'week'], '週期單位'),
  age: int('type 為 age 時的歲數，例如 60 歲退休＝60；否則填 0'),
  tense: en(['unspecified', 'future', 'past'], '事情是否已經發生：明確是過去的事（去了、已經、當年、出生、證書或紀錄上的日期）填 past；明確是未來填 future；看不出來填 unspecified'),
});

export const OP_SCHEMA = obj({
  action: en(['add', 'update', 'delete', 'complete'], '新增／修改既有事項／刪除既有事項／標記既有事項完成'),
  target_id: str('update、delete、complete 時填既有事項的 id（必須來自提供的清單）；add 填空字串'),
  title: str('事項的簡短名稱（不含時間與人名）；update 時不改名稱就填空字串'),
  who: obj({
    scope: en(['current', 'family', 'members', 'unchanged'], '沒說是誰＝current；說全家／大家＝family；說了稱呼或別名＝members；update 不改對象＝unchanged'),
    member_ids: { type: 'array', items: { type: 'string' }, description: 'scope 為 members 時填成員 id；否則空陣列' },
  }),
  when: WHEN_SCHEMA,
});

export const COMMAND_SCHEMA = obj({
  understood: { type: 'boolean', description: '完全無法理解或與行程記事無關時為 false' },
  ops: { type: 'array', items: OP_SCHEMA },
  assumptions: { type: 'array', items: { type: 'string' }, description: '資訊不足時你採用的假設，每條一句、繁體中文、20 字以內；沒有就空陣列' },
});

export const SUGGEST_SCHEMA = obj({
  suggestions: {
    type: 'array',
    items: obj({
      label: str('按鈕文字，12 字以內，例如「每年健康檢查」'),
      op: OP_SCHEMA,
    }),
  },
});

// 圖片辨識：有把握的放 ops（直接執行），不確定的放 options（讓使用者點選後才執行）。
export const IMAGE_SCHEMA = obj({
  understood: { type: 'boolean', description: '圖片中完全找不到可記錄的日期或事項時為 false' },
  ops: { type: 'array', items: OP_SCHEMA, description: '有把握的事項，會直接記下' },
  options: {
    type: 'array',
    description: '不確定的事項：字跡看不清、日期或對象有多種解讀、或不確定使用者是否想記下。會列出讓使用者自己選',
    items: obj({
      reason: str('為什麼不確定，繁體中文、16 字以內，例如「日期看不清楚」「可能是別人的行程」'),
      op: OP_SCHEMA,
    }),
  },
  assumptions: { type: 'array', items: { type: 'string' }, description: '你採用的假設，每條一句、繁體中文、20 字以內；沒有就空陣列' },
});
