# Rakazo 接 LiteLLM SOP

本文件說明如何讓這台 Mac 上的 Rakazo（Colima + docker compose）使用公司的 LiteLLM proxy。
日常啟動、停止、備份請看 [sop.md](./sop.md)。以下指令都在 `rakazo/` 專案根目錄執行，
`rkz` 是 sop.md 第 2 節定義的 alias。

> ⚠️ 開始前：這是個人電腦和公開的 fork。先確認公司允許把 LiteLLM key 和公司資料用在個人架設的服務上
> （對話紀錄會存在本機的 Postgres）。LiteLLM key 只能填進 `.env` 或 Rakazo 的設定畫面，
> 不要貼進聊天、commit 或文件裡。

## 1. 先準備好這些資訊

| 項目 | 範例 | 去哪裡拿 |
|---|---|---|
| LiteLLM 網址 | `https://litellm.example.com/v1` | 公司 LiteLLM 管理者 |
| Virtual key | `sk-...` | LiteLLM 管理後台或管理者 |
| 可用的模型名稱 | `gpt-4o`、`claude-sonnet` | LiteLLM 設定裡的 `model_name` |
| 網址是公開的，還是只在內網 / VPN | | 在沒連 VPN 時打開網址試試 |

確認 key 和網址可用（key 用 `read -s` 輸入，不會顯示在畫面或留在 shell 歷史）：

```bash
read -s LITELLM_KEY
curl -s https://litellm.example.com/v1/models -H "Authorization: Bearer $LITELLM_KEY" | head -c 600
unset LITELLM_KEY
```

看到模型清單就代表網址和 key 都對。

## 2. 內網 LiteLLM 要先開放私有網路（公開網址跳過這節）

Rakazo 預設拒絕連到私有 IP。LiteLLM 只在內網或 VPN 能連時，在 `.env` 加：

```env
MCP_ALLOW_PRIVATE_ENDPOINT=true
RAKAZO_OPENAI_COMPAT_PRIVATE_HOSTS=litellm.example.com
```

- `RAKAZO_OPENAI_COMPAT_PRIVATE_HOSTS` 填主機名稱，不是網址，不能用萬用字元。
- Colima 的容器透過 Mac 上網，Mac 連著 VPN 時通常就連得到。
- 改完要重啟：`rkz up -d`。

## 3. 接上聊天模型（二選一）

### 方式 A：在介面上連（自己用、方便測試，推薦）

1. 打開 http://127.0.0.1:5173 → **Settings → Models** → **OpenAI-compatible**。
2. 填入：
   - **Base URL**：`https://litellm.example.com/v1`
   - **Model id**：LiteLLM 的 `model_name`，例如 `gpt-4o`
   - **API key**：你的 virtual key
3. **Protocol**：
   - GPT、Gemini 等：**Chat Completions**（預設）
   - Claude：建議 **Anthropic Messages**（LiteLLM 支援 `/v1/messages`），thinking 和 prompt caching
     比較能保留。這時 Base URL 填伺服器根網址，有沒有 `/v1` 都可以。
4. **Advanced**：
   - 模型能看圖就勾 **Supports images**，截圖操作電腦的工具才能用。
   - LiteLLM 需要額外 header（例如團隊或專案 id）也在這裡加。
5. 儲存後，到 bot 設定 → **Advanced** → **Model** 選這個模型。

key 會加密存在資料庫，不需要重啟。

### 方式 B：寫在 `.env`（讓 LiteLLM 當整台伺服器的預設模型）

```env
RAKAZO_LOCAL_MODELS=gpt-4o,claude-sonnet
RAKAZO_LOCAL_MODELS_URL=https://litellm.example.com/v1
RAKAZO_LOCAL_MODELS_API_KEY=<你的 virtual key>
# 能看圖的模型
RAKAZO_LOCAL_VISION_MODELS=gpt-4o,claude-sonnet
# 支援 reasoning_effort 的模型（o 系列、有 thinking 的模型）
RAKAZO_LOCAL_REASONING_MODELS=
# 模型的 context 長度和輸出上限，照公司模型的實際規格填
RAKAZO_LOCAL_CONTEXT_WINDOW=128000
RAKAZO_LOCAL_MAX_TOKENS=8192
# LiteLLM 沒開 prompt cache 就關掉
# RAKAZO_LOCAL_PROMPT_CACHE=off

# 要讓它變成所有 bot 的預設模型，再加這三行
PI_DEFAULT_PROVIDER=local
PI_DEFAULT_MODEL=claude-sonnet
PI_DEFAULT_CREDENTIALS=host
```

改完重啟：`rkz up -d`。方式 B 一律走 Chat Completions。

## 4. 工具呼叫（function calling）

不用另外設定。Rakazo 的所有工具（瀏覽器、終端機、檔案、記憶……）都用標準的 tool calling，
LiteLLM 會轉給後面的模型。前提是 LiteLLM 後面的模型本身支援 tool calling；不支援的模型
（例如部分小型開源模型、`*-search-preview`）只能聊天，無法操作電腦。

## 5. 網路搜尋

預設情況下，bot 用 Rakazo 內建的搜尋工具，任何模型都能用，不用設定。

如果想讓模型改用**原廠自己的搜尋**（結果通常更新、會附來源），把模型名稱列進 `.env`：

```env
RAKAZO_HOSTED_WEB_SEARCH_MODELS=gpt-4o,claude-sonnet
```

- 方式 A 和方式 B 接的模型都適用，名稱要跟 Model id 完全一樣。
- 只在 bot 的網路工具開著時生效。
- 依 Protocol 送出不同的參數：

| Protocol | 送出的內容 | Rakazo 內建搜尋 |
|---|---|---|
| Chat Completions | `web_search_options`，LiteLLM 會轉成各家的搜尋（OpenAI、Claude、Gemini、Perplexity） | 保留，模型兩個都能用 |
| Responses | 原廠 `web_search` 工具 | 換掉 |
| Anthropic Messages | Claude 的 `web_search` 伺服器工具（每回合最多 5 次） | 換掉 |

- **原廠搜尋通常會另外計費**，請先確認公司 LiteLLM 有開放，以及費用怎麼算。
- 列進去的模型如果後端不支援搜尋，LiteLLM 會回錯誤；把它從清單拿掉就恢復。

改完重啟：`rkz up -d`。

## 6. 生圖

公司 LiteLLM 有設定圖像模型（例如 `gpt-image-1`、`dall-e-3`、Imagen）時，在 `.env` 設：

```env
MEDIA_GENERATION_PROVIDER=openai
MEDIA_GENERATION_BASE_URL=https://litellm.example.com/v1
MEDIA_GENERATION_API_KEY=<你的 virtual key>
MEDIA_GENERATION_IMAGE_MODEL=gpt-image-1
```

- Rakazo 呼叫 `/images/generations`，只送 `model`、`prompt`、`n: 1`，任何後端都能接。
- 回傳 `b64_json` 或圖片網址都可以。**圖片網址必須是公開網址**，指到公司內網的網址會被安全機制擋下。
- 這是整台伺服器共用的設定。生圖工具預設每次都需要你按同意。
- 方式 A 在介面上接的連線不會拿來生圖，生圖只看這裡的設定。

改完重啟：`rkz up -d`。用 ChatGPT 帳號登入的生圖（之前加的功能）不受影響；兩者都有時，
可以在 **Settings → Models → Image model** 選要用哪一個。

## 7. 生影片

LiteLLM 沒有 Rakazo 需要的影片工作 API，影片仍要用 OpenRouter 或 fal，
設定方式見 `docs/self-host-models.md` 的 Image and video generation 一節。

## 8. Embedding 模型

Rakazo 本身不直接呼叫 embedding。「用意思找回記憶」是交給外接的記憶服務
（**Settings → Memory → Connect memory provider**），由記憶服務自己做 embedding。

要讓 embedding 走公司 LiteLLM，做法是自架一個可以設定 embedding 端點的記憶服務
（Hindsight 或 Honcho），把它的 embedding 指到 LiteLLM，再從 Rakazo 連過去。
這部分尚未設定；各服務的實際設定方式以官方文件為準，設定好後補在這一節。

## 9. 驗證

1. 健康檢查：`curl -s http://127.0.0.1:3100/internal/health`，要有 `"ok":true`。
2. 在 bot 聊天裡依序測試：
   - 「你現在用的是哪個模型？」（確認模型接對）
   - 「幫我打開瀏覽器查今天的新聞」（確認 tool calling 和操作電腦）
   - 「搜尋 LiteLLM 最新版本是多少，附上來源」（確認網路搜尋）
   - 「畫一隻戴眼鏡的貓」（確認生圖，需要先按同意）
3. 有問題時看 log：`rkz logs -f api`、`rkz logs -f worker`。

## 10. 常見問題

| 狀況 | 原因與處理 |
|---|---|
| 儲存連線時說 endpoint 不允許 | 內網網址：照第 2 節開放私有網路並重啟 |
| `401` / `403` | key 錯、過期，或這個 key 沒有該模型的權限 |
| `404 model not found` | Model id 要跟 LiteLLM 的 `model_name` 完全一樣 |
| bot 不會用工具，只會講話 | 該模型不支援 tool calling，換模型 |
| 看不到截圖、說無法看圖 | 沒勾 **Supports images** 或沒列進 `RAKAZO_LOCAL_VISION_MODELS` |
| 加了 `RAKAZO_HOSTED_WEB_SEARCH_MODELS` 後請求失敗 | 後端模型不支援原廠搜尋，從清單移除 |
| 生圖失敗 | 圖像模型名稱不對、key 沒權限，或回傳的圖片網址在內網 |
| 回答被截斷 | 調高 `RAKAZO_LOCAL_MAX_TOKENS`（不能超過 context 的四分之一） |
| 很常碰到 rate limit | 設 `RAKAZO_LOCAL_TOKENS_PER_MINUTE` 為公司配額 |
