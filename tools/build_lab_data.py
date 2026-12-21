"""把 Kaggle「S&P 500 stock data」(camnugent, CC0) 的 all_stocks_5yr.csv
整理成研究实验室用的周收盘价宽表 site/data/sp500-weekly.csv。

用法：python tools/build_lab_data.py all_stocks_5yr.csv site/data/sp500-weekly.csv
"""
import sys
import pandas as pd

src, dst = sys.argv[1], sys.argv[2]
df = pd.read_csv(src, parse_dates=["date"])
close = df.pivot(index="date", columns="Name", values="close")
close = close.dropna(axis=1)  # 只保留五年里每天都有数据的股票

# 原始数据里这几次分拆、送股没有做复权：按事件当天的价格比例把之前的价格调低
for tic, day in [("BAX", "2015-07-01"), ("NI", "2015-07-02"), ("EBAY", "2015-07-20"),
                 ("DISCA", "2014-08-07"), ("DISCK", "2014-08-07")]:
    i = close.index.get_loc(pd.Timestamp(day))
    ratio = close[tic].iloc[i] / close[tic].iloc[i - 1]
    close.iloc[:i, close.columns.get_loc(tic)] *= ratio

# 单日录入错误：价格跳走又马上回来，用前一天的价格代替
for tic, day in [("LNT", "2016-05-19"), ("NWL", "2017-09-14")]:
    i = close.index.get_loc(pd.Timestamp(day))
    close.iloc[i, close.columns.get_loc(tic)] = close[tic].iloc[i - 1]

weekly = close.resample("W-FRI").last()
weekly.index = weekly.index.strftime("%Y-%m-%d")
weekly.index.name = "date"
weekly.round(2).to_csv(dst)
print(weekly.shape)
