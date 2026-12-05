from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response


class StandardPagination(PageNumberPagination):
    page_size = 20
    page_size_query_param = "page_size"
    max_page_size = 100

    def get_paginated_response(self, data):
        return Response(
            {
                "success": True,
                "message": "",
                "data": data,
                "meta": {
                    "page": self.page.number,
                    "page_size": self.get_page_size(self.request),
                    "total": self.page.paginator.count,
                    "total_pages": self.page.paginator.num_pages,
                },
            }
        )

    def get_paginated_response_schema(self, schema):
        return {
            "type": "object",
            "properties": {
                "success": {"type": "boolean"},
                "message": {"type": "string"},
                "data": schema,
                "meta": {"type": "object"},
            },
        }


def paginate(request, view, items, to_dict=None, *, render_page=None):
    """Paginate a queryset or list (envelope response). Each item is rendered with `to_dict`, or
    the whole page at once with `render_page(items) -> list[dict]`, which lets a list load what
    its rows need in a fixed number of queries instead of a few queries per row (Phase 8)."""
    paginator = StandardPagination()
    page = list(paginator.paginate_queryset(items, request, view=view) or [])
    data = render_page(page) if render_page is not None else [to_dict(item) for item in page]
    return paginator.get_paginated_response(data)
