---
'@astryxdesign/core': patch
---

[fix] TreeList: controls in a row's start and end content, open shadow roots included, are no longer Tab stops of their own; a control inside a closed shadow root, which the tree cannot reach, and a link in a row's label keep theirs. F2 on a row moves focus to its first control, Tab and Shift+Tab move between the row's controls, and Escape or F2 returns to the row; Enter or Space on the row still clicks its first link or button. (#14763)
@imdreamrunner
