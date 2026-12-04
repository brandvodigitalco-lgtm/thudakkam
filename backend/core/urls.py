from django.urls import path

from core import views

urlpatterns = [
    path("reference/countries/", views.CountryList.as_view(), name="ref-countries"),
    path("reference/locations/", views.LocationList.as_view(), name="ref-locations"),
    path("reference/languages/", views.LanguageList.as_view(), name="ref-languages"),
    path("reference/religions/", views.ReligionList.as_view(), name="ref-religions"),
    path("reference/communities/", views.CommunityList.as_view(), name="ref-communities"),
    path("reference/sub-communities/", views.SubCommunityList.as_view(), name="ref-sub-communities"),
    path("reference/nakshatras/", views.NakshatraList.as_view(), name="ref-nakshatras"),
    path("reference/rashis/", views.RashiList.as_view(), name="ref-rashis"),
    path("cms/pages/<slug:slug>/", views.CMSPageView.as_view(), name="cms-page"),
    path("i18n/<slug:namespace>/", views.TranslationNamespaceView.as_view(), name="i18n-namespace"),
]
