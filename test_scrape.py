import urllib.request
from bs4 import BeautifulSoup
import re

url = "https://nutrition.umd.edu/label.aspx?RecNumAndPort=119370*1"
req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
try:
    with urllib.request.urlopen(req) as response:
        html = response.read().decode('utf-8')
        
        soup = BeautifulSoup(html, "html.parser")
        text = soup.get_text(separator=' ', strip=True)
        print("Page Text Summary:")
        print(text[:1000])
        print("...")
        if "ngredient" in text.lower():
            idx = text.lower().find("ngredient")
            print("Ingredients Snippet:", text[max(0, idx-20):idx+300])
        else:
            print("Still no ingredients word found.")
except Exception as e:
    print("Error:", e)
