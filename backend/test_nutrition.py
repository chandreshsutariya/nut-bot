import urllib.request
from bs4 import BeautifulSoup
import re

url = "https://nutrition.umd.edu/?locationNum=16"
req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla'})
with urllib.request.urlopen(req) as response:
    soup = BeautifulSoup(response.read(), "html.parser")
    links = soup.find_all("a", href=re.compile("label.aspx"))
    for link in links[:5]:
        href = link.get("href")
        print("Checking", href)
        req2 = urllib.request.Request("https://nutrition.umd.edu/"+href, headers={'User-Agent': 'Mozilla'})
        try:
            with urllib.request.urlopen(req2) as r2:
                soup2 = BeautifulSoup(r2.read(), "html.parser")
                cal = soup2.body.text
                if "Calories" in cal:
                    print("Found Calories! Looking for elements...")
                    # Usually it's in a font tag or specific div
                    labels = soup2.find_all("font")
                    for l in labels:
                        if "Calories" in l.text or "Protein" in l.text or "Total Fat" in l.text or "Carb" in l.text:
                            print(l.parent.text.strip())
                    break
        except Exception as e:
            pass
