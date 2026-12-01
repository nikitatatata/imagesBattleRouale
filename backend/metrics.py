from prometheus_client import Counter


HTTP_REQUESTS_TOTAL = Counter(
    "http_requests_total",
    "Total number of HTTP requests handled by the application.",
    ("method", "path", "status"),
)