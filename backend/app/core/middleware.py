from starlette.types import ASGIApp, Receive, Scope, Send


class OAuthCallbackQueryRedactionMiddleware:
    """Keep OAuth codes and state values out of Uvicorn access logs."""

    def __init__(self, app: ASGIApp, callback_path: str):
        self.app = app
        self.callback_path = callback_path

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope.get("path") == self.callback_path:
            # The inner app receives the original query parameters so it can
            # finish OAuth. Uvicorn retains the outer scope for access logging.
            # Leave that scope query-free after copying it.
            app_scope = scope.copy()
            scope["query_string"] = b""
            await self.app(app_scope, receive, send)
            return
        await self.app(scope, receive, send)
