import requests
from bs4 import BeautifulSoup
import re
import time
from typing import Dict, List, Any
from datetime import datetime

# In-memory caches to speed up requests during the same day
# Key: 'YYYY-MM-DD', Value: Menu Dict
MENU_CACHE = {}
# Key: 'RecNumAndPort', Value: { 'ingredients': str, 'is_swaminarayan': bool }
INGREDIENT_CACHE = {}

BASE_MENU_URL = "https://nutrition.umd.edu/longmenu.aspx"
BASE_LABEL_URL = "https://nutrition.umd.edu/label.aspx?RecNumAndPort="

LOCATIONS = {
    16: "South Campus",
    19: "Yahentamitsi Dining Hall",
    51: "251 North"
}


def get_item_details(rec_num: str) -> Dict[str, Any]:
    if rec_num in INGREDIENT_CACHE:
        return INGREDIENT_CACHE[rec_num]
        
    url = f"{BASE_LABEL_URL}{rec_num}"
    try:
        response = requests.get(url, headers={'User-Agent': 'Mozilla/5.0'})
        if response.status_code != 200:
            INGREDIENT_CACHE[rec_num] = {'ingredients': '', 'is_swaminarayan': False, 'nutrition': {'calories': 0, 'protein': 0, 'carbs': 0, 'fat': 0}}
            return INGREDIENT_CACHE[rec_num]
            
        soup = BeautifulSoup(response.text, "html.parser")
        text = soup.get_text(separator='\n', strip=True)
        
        ingredients_str = ""
        lower_text = text.lower()
        start_idx = lower_text.find("ngredient")
        if start_idx != -1:
            # Find the end of the relevant data section (the disclaimer footer)
            end_idx = lower_text.find("the nutrient composition of food may vary")
            if end_idx != -1 and end_idx > start_idx:
                ingredients_str = text[start_idx:end_idx].strip()
            else:
                # Fallback to a large chunk if disclaimer is missing
                ingredients_str = text[start_idx:start_idx+5000].strip()
        
        nutrition_data = {
            "calories": 0.0,
            "protein": 0.0,
            "carbs": 0.0,
            "fat": 0.0
        }
        
        for line in text.split('\n'):
            line = line.strip()
            if line.startswith("Calories") and not line.startswith("Calories per serving") and "kcal" in line:
                match = re.search(r"Calories\s+([\d.]+)", line)
                if match: nutrition_data['calories'] = float(match.group(1))
            elif line.startswith("Protein"):
                match = re.search(r"Protein\s+([\d.]+)", line)
                if match: nutrition_data['protein'] = float(match.group(1))
            elif line.startswith("Carbohydrates") or (line.startswith("Total Carbohydrate") and "g" in line):
                match = re.search(r"(?:Carbohydrates|Total Carbohydrate\.?)\s*([\d.]+)", line)
                if match: nutrition_data['carbs'] = float(match.group(1))
            elif line.startswith("Fat") and not line.startswith("Fatty Acid"):
                match = re.search(r"Fat\s+([\d.]+)", line)
                if match: nutrition_data['fat'] = float(match.group(1))
        
        res = {
            'ingredients': ingredients_str,
            'nutrition': nutrition_data
        }
        INGREDIENT_CACHE[rec_num] = res
        return res
        
    except Exception as e:
        print(f"Error fetching {rec_num}: {e}")
        return {'ingredients': '', 'is_swaminarayan': False, 'nutrition': {'calories': 0, 'protein': 0, 'carbs': 0, 'fat': 0}}

def scrape_menus(date_str: str) -> Dict[str, Any]:
    if date_str in MENU_CACHE:
        return MENU_CACHE[date_str]
        
    result = {
        "date": date_str,
        "locations": {}
    }
    
    for loc_id, loc_name in LOCATIONS.items():
        url = f"https://nutrition.umd.edu/?locationNum={loc_id}"
        print(f"Scraping Location: {loc_name}")
        
        try:
            res = requests.get(url, headers={'User-Agent': 'Mozilla/5.0'})
            soup = BeautifulSoup(res.text, "html.parser")
            
            # Dynamic meal period detection from tabs
            tabs = soup.select('ul.nav-tabs a')
            meals_on_page = {}
            for tab in tabs:
                href = tab.get('href')
                if href and href.startswith('#'):
                    pane_id = href.replace('#', '')
                    meal_name = tab.text.strip()
                    meals_on_page[meal_name] = pane_id
            
            location_result = {}
            # If no tabs found, fallback to old hardcoded logic just in case
            if not meals_on_page:
                meals_on_page = {"Breakfast": "pane-1", "Lunch": "pane-2", "Dinner": "pane-3"}

            for meal_name, pane_id in meals_on_page.items():
                categories = {}
                current_category = "General"
                
                pane = soup.find("div", id=pane_id)
                if pane:
                    for tag in pane.find_all(['h6', 'h5', 'h4', 'h3', 'h2', 'a']):
                        if tag.name.startswith('h'):
                            current_category = tag.text.strip()
                        elif tag.name == 'a' and "label.aspx?RecNumAndPort=" in tag.get("href", ""):
                            item_name = tag.text.strip()
                            rec_num = tag.get("href").split("RecNumAndPort=")[1]
                            
                            # Extract dietary tags from sibling column
                            dietary_tags = []
                            row = tag.find_parent('div', class_='menu-item-row')
                            if row:
                                for img in row.find_all('img', class_='nutri-icon'):
                                    alt_text = img.get('alt', '').strip()
                                    if alt_text:
                                        dietary_tags.append(alt_text)
                            
                            # Fetch details
                            details = get_item_details(rec_num)
                            
                            if current_category not in categories:
                                categories[current_category] = []
                            categories[current_category].append({
                                "name": item_name,
                                "recNum": rec_num,
                                "tags": dietary_tags,
                                "ingredients": details['ingredients'],
                                "nutrition": details.get('nutrition', {'calories': 0, 'protein': 0, 'carbs': 0, 'fat': 0})
                            })
                
                # Filter out empty categories
                filtered_categories = {k: v for k, v in categories.items() if len(v) > 0}
                location_result[meal_name] = filtered_categories
                
            result["locations"][loc_name] = location_result
            
        except Exception as e:
            print(f"Error scraping {loc_name}: {e}")
            result["locations"][loc_name] = {"Breakfast": [], "Lunch": [], "Dinner": []}
            
    MENU_CACHE[date_str] = result
    return result

if __name__ == '__main__':
    # Test script output
    today = datetime.now().strftime('%Y-%m-%d')
    res = scrape_menus(today)
    print(res)
