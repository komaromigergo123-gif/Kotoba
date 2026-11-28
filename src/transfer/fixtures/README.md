# External spreadsheet fixture

`openpyxl-3.1.xlsx` is the unmodified two-sheet, one-cell workbook attached to
[ExcelJS issue 2663](https://github.com/exceljs/exceljs/issues/2663):
[original download](https://github.com/exceljs/exceljs/files/13975242/test.xlsx).
The reporter supplies the openpyxl generation code. The ZIP has openpyxl 3.1
application metadata, inline strings, and absolute worksheet relationship paths.
It contains only an empty `Sheet` and `test!A1 = "new value"`; no personal vocabulary.
SHA-256: `67b88e5814492eb3f06c657e73112d087d44aada83914588717411341045ba9b`.

Tests read this original file unchanged. The separate synthetic contextual fixture
helper fills its two worksheets with explicitly synthetic vocabulary and sentences
using JavaScript ZIP/XML edits, retaining the external container, styles and relationships.
It does not run Python or resave through ExcelJS. A prefixed derivative reproduces
the literal tag-name failure in ExcelJS 4.4.0 before testing the compatibility adapter.
ExcelJS-generated workbooks are tested independently.
