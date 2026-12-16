using System;
using System.Collections.Generic;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Data.Migrations
{
    /// <inheritdoc />
    public partial class AddBiomatchaToJob : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "CancelRequestedAt",
                table: "Jobs",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<double>(
                name: "Coverage",
                table: "Jobs",
                type: "double precision",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "InputFileName",
                table: "Jobs",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "ObjectCount",
                table: "Jobs",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<double>(
                name: "Purity",
                table: "Jobs",
                type: "double precision",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "SegmentationMethod",
                table: "Jobs",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<List<string>>(
                name: "Warnings",
                table: "Jobs",
                type: "text[]",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "CancelRequestedAt",
                table: "Jobs");

            migrationBuilder.DropColumn(
                name: "Coverage",
                table: "Jobs");

            migrationBuilder.DropColumn(
                name: "InputFileName",
                table: "Jobs");

            migrationBuilder.DropColumn(
                name: "ObjectCount",
                table: "Jobs");

            migrationBuilder.DropColumn(
                name: "Purity",
                table: "Jobs");

            migrationBuilder.DropColumn(
                name: "SegmentationMethod",
                table: "Jobs");

            migrationBuilder.DropColumn(
                name: "Warnings",
                table: "Jobs");
        }
    }
}
