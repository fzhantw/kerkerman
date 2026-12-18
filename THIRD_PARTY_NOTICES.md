# 第三方資料與授權聲明（Third-Party Notices）

本專案的顏文字資料包含下列第三方內容。這份文件只說明第三方內容的授權；本專案自己的程式碼與文件並未以 MIT 或其他開放原始碼授權釋出。

## kaomoji-collection

- 來源：https://github.com/kaomojiya-collection/kaomoji-collection
- 套件：`kaomoji-collection` 1.0.0（npm）
- 原始出處：顔文字屋 Kaomojiya（https://www.kaomojiya.org）
- 授權：MIT License

### 本專案中包含此資料的檔案

- `public/data/kaomoji-groups.json`：每個群組的 `kaomoji` 陣列與 `sourceCategories` 欄位

### 本專案對原始資料所做的修改

- 移除重複與多行的顏文字
- 加上顯示寬度與結構特徵標記
- 依原始分類整理成群組，並加上中文名稱、情緒分類、使用情境與例句（這些新增欄位不屬於原始資料）

### 授權全文

```
MIT License

Copyright (c) 2026 Kaomojiya (https://www.kaomojiya.org)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
