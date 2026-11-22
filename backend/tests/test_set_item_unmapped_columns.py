"""Guards the release-N half of moving people and data off the church (F-1).

Deploy runs `alembic upgrade head` and only then swaps containers
(.github/workflows/deploy.yml), so a column can be dropped safely only once no
deployed image names it. F-1 keeps the old columns and tables in the database
(F-1b drops them) but takes every mapping off them now, so the image that ships
with F-1 never reads or writes them. These tests are what notices a mapping
that comes back.
"""

from sqlalchemy import select

from app.models import Base, Score, Song, User

UNMAPPED_TABLES = ("set_items", "weeks", "score_assets")
UNMAPPED_COLUMNS = {
    User: ("church_id", "role"),
    Song: ("church_id",),
    Score: ("church_id", "week_of", "status"),
}


# AC-4
def test_metadata_should_not_declare_the_tables_f1b_drops_AC_4():
    declared = set(Base.metadata.tables)

    for table in UNMAPPED_TABLES:
        assert table not in declared


# AC-4
def test_models_should_not_map_the_columns_f1b_drops_AC_4():
    for model, columns in UNMAPPED_COLUMNS.items():
        mapped = set(model.__mapper__.columns.keys())
        assert mapped.isdisjoint(columns), (model.__name__, sorted(mapped & set(columns)))


# AC-4
def test_reading_a_model_should_not_name_the_columns_f1b_drops_AC_4():
    # The mapper check above is about the declaration; this is about the SQL an
    # image would actually send once F-1b has dropped the columns.
    for model, columns in UNMAPPED_COLUMNS.items():
        compiled = str(select(model).compile())
        table = model.__tablename__
        for column in columns:
            assert f"{table}.{column}" not in compiled, (table, column)
