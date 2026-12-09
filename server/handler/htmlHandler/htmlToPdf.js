const puppeteer = require('puppeteer');

let sharedBrowser = null;
let browserLaunchPromise = null;

class HtmlToPdf {
    constructor() {
        
    }

    static async getBrowser() {
        if (sharedBrowser && sharedBrowser.connected) {
            return sharedBrowser;
        }
        if (!browserLaunchPromise) {
            browserLaunchPromise = puppeteer.launch({
                headless: true,
                args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
            }).then((browser) => {
                sharedBrowser = browser;
                browser.on('disconnected', () => {
                    if (sharedBrowser === browser) {
                        sharedBrowser = null;
                    }
                });
                return browser;
            }).finally(() => {
                browserLaunchPromise = null;
            });
        }
        return browserLaunchPromise;
    }

    static async closeSharedBrowser() {
        if (sharedBrowser) {
            const toClose = sharedBrowser;
            sharedBrowser = null;
            await toClose.close().catch(() => {});
        }
    }

    async createAnySizePdfFromHtmlDynamicMultipleHeaderFooters(htmlContent, pdfEvents, pdfProperties) {
        let page = null;
        try {
            const browser = await HtmlToPdf.getBrowser();
            page = await browser.newPage();

            // Set the content for the page
            await page.setContent(htmlContent);

            // Add dynamic headers and footers
            if (Array.isArray(pdfEvents)) {
                for (const pdfEvent of pdfEvents) {
                    if (pdfEvent.enabled && pdfEvent.location) {
                        if (pdfEvent.location.toLowerCase() === 'header' && (pdfEvent.url || pdfEvent.table)) {
                            await this.insertHeader(page, pdfEvent);
                        } else if (pdfEvent.location.toLowerCase() === 'footer' && (pdfEvent.url || pdfEvent.table)) {
                            await this.insertFooter(page, pdfEvent);
                        }
                    }
                }
            }

            // Create the PDF (apply pdfProperties if provided)
            const pdfBuffer = await page.pdf(
                pdfProperties
                    ? {
                        format: pdfProperties.format || pdfProperties.pdfSize || 'A4',
                        margin: pdfProperties.margin || { top: 10, bottom: 10, left: 10, right: 10 },
                        landscape: Boolean(pdfProperties.landscape)
                    }
                    : undefined
            );

            // Handle watermark and signatures
            if (Array.isArray(pdfEvents)) {
                for (const pdfEvent of pdfEvents) {
                    if (pdfEvent.eventType?.toLowerCase() === 'watermark') {
                        // Implement watermark logic here, if needed
                    } else if (pdfEvent.eventType?.toLowerCase() === 'sign') {
                        // Implement digital signature logic here, if needed
                    }
                }
            }

            return pdfBuffer; // Return the final PDF buffer
        } finally {
            // Always close per-request page; shared browser is reused and closed on shutdown
            if (page) {
                await page.close().catch(() => {});
            }
        }
    }
    
    // Insert Header
    async insertHeader(page, pdfEvent) {
        const headerContent = pdfEvent.url || ''; // Modify this to include table or other elements
        await page.evaluate((header) => {
            const headerDiv = document.createElement('div');
            headerDiv.innerHTML = header;
            headerDiv.style.position = 'fixed';
            headerDiv.style.top = '0';
            headerDiv.style.left = '0';
            headerDiv.style.width = '100%';
            headerDiv.style.textAlign = 'center';
            headerDiv.style.backgroundColor = 'white';
            document.body.appendChild(headerDiv);
        }, headerContent);
    }
    
    // Insert Footer
    async insertFooter(page, pdfEvent) {
        const footerContent = pdfEvent.url || ''; // Modify this to include table or other elements
        await page.evaluate((footer) => {
            const footerDiv = document.createElement('div');
            footerDiv.innerHTML = footer;
            footerDiv.style.position = 'fixed';
            footerDiv.style.bottom = '0';
            footerDiv.style.left = '0';
            footerDiv.style.width = '100%';
            footerDiv.style.textAlign = 'center';
            footerDiv.style.backgroundColor = 'white';
            document.body.appendChild(footerDiv);
        }, footerContent);
    }
}
module.exports = HtmlToPdf;