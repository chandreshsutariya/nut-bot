from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from datetime import datetime
import scraper

app = FastAPI(title="Swaminarayan UMD Menu API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/api/menu")
def get_menu():
    today = datetime.now().strftime('%Y-%m-%d')
    # Because scraping all items takes a while initially, it's beneficial that subsequent
    # hits to scrape_menus will be cached in MENU_CACHE.
    # In a production app, this would be a background job.
    res = scraper.scrape_menus(today)
    return res

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=9088)
