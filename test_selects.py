import urllib.request
from bs4 import BeautifulSoup

url = "https://nutrition.umd.edu/"
req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
try:
    with urllib.request.urlopen(req) as response:
        html = response.read().decode('utf-8')
        soup = BeautifulSoup(html, "html.parser")
        
        selects = soup.find_all("select")
        for s in selects:
            print("Select name:", s.get("name"), "id:", s.get("id"))
            for o in s.find_all("option"):
                print("  Option:", o.get("value"), o.text.strip())
        
        forms = soup.find_all("form")
        for f in forms:
            print("Form action:", f.get("action"))
except Exception as e:
    print("Error:", e)
