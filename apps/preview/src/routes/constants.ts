/** File types the open dialog offers; the kind is still detected by content. */
export const DECK_FILE_ACCEPT = ".pptx,.ppsx,.pptm,.lilideck,.json";

export const IMAGE_FILE_ACCEPT = "image/png,image/jpeg,image/gif,.png,.jpg,.jpeg,.gif";

export const MIME = {
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  bundle: "application/octet-stream",
  json: "application/json",
} as const;

export const DEFAULT_FILE_NAME = "untitled";

/** How long a notice stays on screen, in milliseconds. */
export const NOTICE_TIMEOUT = 4000;

/**
 * The batch from 04-semantic.md, "Пример", without its `title-chart` slide: release 0.1
 * has no chart feature and no `title-chart` layout (roadmap.md). Restore the third
 * operation when the chart stage lands.
 */
export const EXAMPLE_OPS = `[
  {
    "op": "addSlide",
    "layout": "title",
    "slots": { "title": "Итоги третьего квартала", "subtitle": "Отдел продаж, октябрь 2026" }
  },
  {
    "op": "addSlide",
    "layout": "title-content",
    "slots": {
      "title": "Главное",
      "body": [
        "Выручка выросла на **18%**",
        { "text": "Отток снизился", "children": ["на 2 п.п. к прошлому кварталу"] },
        "Подробности — [в отчёте](https://example.com/report)"
      ]
    },
    "notes": "Начать с выручки."
  }
]
`;
