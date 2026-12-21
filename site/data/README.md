# 研究实验室数据

## sp500-weekly.csv

- 内容：2013-02 至 2018-02，470 只股票的周五收盘价（美元），行是日期，列是股票代码。
- 来源：Kaggle「S&P 500 stock data」（作者 camnugent），授权为 CC0 公共领域：https://www.kaggle.com/datasets/camnugent/sandp500
- 处理：只保留五年里每天都有数据的股票；修正了 BAX、NI、EBAY、DISCA、DISCK 分拆或送股当天未复权的价格，以及 LNT、NWL 两处单日录入错误；按周五取最后一个收盘价。脚本见 `tools/build_lab_data.py`。
- 局限：只包含 2018 年 2 月仍在指数里的股票，有幸存者偏差；收盘价未加回分红。
