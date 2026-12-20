using System;
using System.Text.Json;
using Microsoft.EntityFrameworkCore.Migrations;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;

#nullable disable

namespace Data.Migrations
{
    /// <inheritdoc />
    public partial class ReplaceComparisonLinksWithSizeReference : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "ParticleComparisonLinks");

            migrationBuilder.AddColumn<JsonDocument>(
                name: "SizeReference",
                table: "Jobs",
                type: "jsonb",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "SizeReference",
                table: "Jobs");

            migrationBuilder.CreateTable(
                name: "ParticleComparisonLinks",
                columns: table => new
                {
                    Id = table.Column<int>(type: "integer", nullable: false)
                        .Annotation("Npgsql:ValueGenerationStrategy", NpgsqlValueGenerationStrategy.IdentityByDefaultColumn),
                    MonolayerJobId = table.Column<Guid>(type: "uuid", nullable: false),
                    SegmentationJobId = table.Column<Guid>(type: "uuid", nullable: false),
                    CreatedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    CreatedById = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ParticleComparisonLinks", x => x.Id);
                    table.ForeignKey(
                        name: "FK_ParticleComparisonLinks_Jobs_MonolayerJobId",
                        column: x => x.MonolayerJobId,
                        principalTable: "Jobs",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ParticleComparisonLinks_Jobs_SegmentationJobId",
                        column: x => x.SegmentationJobId,
                        principalTable: "Jobs",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_ParticleComparisonLinks_MonolayerJobId_SegmentationJobId",
                table: "ParticleComparisonLinks",
                columns: new[] { "MonolayerJobId", "SegmentationJobId" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_ParticleComparisonLinks_SegmentationJobId",
                table: "ParticleComparisonLinks",
                column: "SegmentationJobId");
        }
    }
}
